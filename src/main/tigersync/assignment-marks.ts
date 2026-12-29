import {
  isAssignmentPersonalMark, type AssignmentPersonalMark, type AssignmentPersonalMarks,
} from "../../shared/assignment-personal-marks";
import { isAssignmentComplete, type Assignment } from "../../shared/assignments";
import type { TigerSyncCategory } from "../../shared/tigersync";
import { AssignmentPersonalMarkStore, withMark, type AssignmentMarkEdit } from "../assignments/assignment-personal-marks";
import type { Assignments } from "../assignments/assignments";
import type { SchoolSession } from "../school/school-login";
import { moodleOrigin } from "../school/school-http";
import { isRecord } from "../timetable/course-selection";
import { checkSyncAccount, editAge, TigerSyncClient, TigerSyncError, type SyncAccount } from "./client";
import type { CourseSync } from "./courses";

import { noteSyncApplied } from "./sync-apply-report";
import type { SyncPass } from "./sync-pass";

function assignmentId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function serverMark(value: unknown) {
  if (value === "none") return null;
  if (value === "ignored") return "archived";
  if (isAssignmentPersonalMark(value)) return value;
}

function snapshotMarks(snapshot: Record<string, unknown>): AssignmentPersonalMarks {
  const { assignments, assignment_overrides: overrides } = snapshot;
  if (!Array.isArray(assignments) || !Array.isArray(overrides)) throw new Error("Invalid TigerSync assignment snapshot");
  const moodleIds = new Map<number, number>();
  for (const row of assignments as unknown[]) {
    if (!isRecord(row)) throw new Error("Invalid TigerSync assignment");
    if (assignmentId(row.id) && assignmentId(row.moodle_assignment_id)) moodleIds.set(row.id, row.moodle_assignment_id);
  }
  const stamps = new Map<number, number>();
  const marks: AssignmentPersonalMarks = {};
  for (const row of overrides as unknown[]) {
    if (!isRecord(row)) throw new Error("Invalid TigerSync assignment override");
    const id = assignmentId(row.moodle_assignment_id) ? row.moodle_assignment_id
      : typeof row.user_assignment_id === "number" ? moodleIds.get(row.user_assignment_id) : undefined;
    if (id === undefined) continue;
    const mark = serverMark(row.local_status);
    if (mark === undefined) throw new Error("Invalid TigerSync assignment mark");
    const stamp = typeof row.local_status_hlc === "number" ? row.local_status_hlc : 0;
    const previous = stamps.get(id) ?? -1;
    if (stamp < previous || (stamp === previous && marks[id] === "archived" && mark === "locally_completed")) continue;
    stamps.set(id, stamp);
    if (mark === null) delete marks[id];
    else marks[id] = mark;
  }
  return marks;
}

function assignmentUpload(assignment: Assignment) {
  return {
    moodle_assignment_id: assignment.id,
    course_no: assignment.courseNo.slice(0, 64),
    course_name: assignment.courseName.slice(0, 256),
    title: assignment.title.slice(0, 512),
    due_at: assignment.dueAt === null ? null : new Date(assignment.dueAt).toISOString(),
    moodle_url: new URL(`/mod/assign/view.php?id=${assignment.cmid}`, moodleOrigin).href,
    is_submitted: isAssignmentComplete(assignment),
  };
}

function missingAssignment(error: unknown) {
  return error instanceof TigerSyncError && error.status === 404 && error.code === "assignment_not_found";
}

const category = "sync_assignments" satisfies TigerSyncCategory;

export interface DifferingMark {
  id: number;
  local: AssignmentPersonalMark;
  server: AssignmentPersonalMark;
}

interface MarkConflict {
  session: SchoolSession;
  // Re-enable choices apply to the whole category. Ordinary conflicts apply only to these marks.
  marks?: DifferingMark[];
}

export class AssignmentMarkSync {
  private pendingConflict?: MarkConflict;
  private answer?: MarkConflict & { keepLocal: boolean; answeredAt: string };

  constructor(
    private readonly client: TigerSyncClient,
    private readonly assignments: Assignments,
    private readonly store: AssignmentPersonalMarkStore,
  ) {}

  conflict(session: SchoolSession) {
    return this.pendingConflict?.session === session ? this.pendingConflict : undefined;
  }

  /** The category-wide difference found after assignment sync was switched back on. */
  reenableConflict(session: SchoolSession) {
    const conflict = this.conflict(session);
    return conflict && !conflict.marks;
  }

  /** Marks another device changed while this device held a different mark. */
  differingMarks(session: SchoolSession) {
    return this.conflict(session)?.marks;
  }

  resolve(session: SchoolSession, keepLocal: boolean, reenable: boolean) {
    const conflict = this.conflict(session);
    if (!conflict || !conflict.marks !== reenable) return;
    this.answer = { ...conflict, keepLocal, answeredAt: new Date().toISOString() };
    this.pendingConflict = undefined;
  }

  resetConflict() {
    this.pendingConflict = undefined;
    this.answer = undefined;
  }

  async sync(
    { session, account, reenabled, finishChecks }: SyncPass, changed: () => void,
    courses: CourseSync, coursesChanged: () => void,
  ) {
    checkSyncAccount(account);
    const conflict = this.conflict(session);
    if (conflict) {
      if (conflict.marks) await this.sendEdits(session, account, changed);
      return;
    }
    const previous = await this.store.readState(account.studentId, account.isCurrent);
    checkSyncAccount(account);
    const checking = reenabled.includes(category);
    const answer = this.answer?.session === session ? this.answer : undefined;
    const { revision, snapshot } = await this.client.pullForConflict(account, previous.revision,
      ({ entity_type }) => entity_type === "assignment_override" || entity_type === "assignment", checking || !!answer);
    checkSyncAccount(account);
    if (snapshot || revision !== previous.revision) {
      const remote = snapshot && snapshotMarks(snapshot);
      const ignores = checking && snapshot ? await courses.checkAssignmentIgnores(snapshot) : undefined;
      const editedAt = new Date().toISOString();
      let nextConflict: MarkConflict | undefined;
      checkSyncAccount(account);
      await this.store.update(account.studentId, (current) => {
        if (!account.isCurrent()) return;
        if (!remote) return { ...current, revision };
        const ids = new Set([...Object.keys(remote), ...Object.keys(current.marks)]);
        const differences = [...ids].map(Number).filter((id) => remote[id] !== current.marks[id]);
        if (checking && current.revision !== undefined && !answer && (differences.length || ignores?.differ)) {
          nextConflict = { session };
          return;
        }
        const marks = { ...remote };
        const pending = { ...current.pending };
        if (answer?.keepLocal) {
          for (const id of answer.marks?.map((mark) => mark.id) ?? differences) {
            if (!pending[id] || pending[id].editedAt <= answer.answeredAt) {
              pending[id] = { mark: current.marks[id] ?? null, editedAt: answer.answeredAt };
            }
          }
        } else if (answer && !answer.marks) {
          for (const [id, edit] of Object.entries(pending)) {
            if (edit.editedAt <= answer.answeredAt) delete pending[id];
          }
        } else if (current.revision === undefined && Object.keys(remote).length === 0) {
          // Migrate pre-sync local marks into an empty cloud account.
          for (const [id, mark] of Object.entries(current.marks)) {
            if (mark) pending[id] ??= { mark, editedAt };
          }
        }
        for (const [id, { mark }] of Object.entries(pending)) {
          if (mark === null) delete marks[Number(id)];
          else marks[Number(id)] = mark;
        }
        if (!answer) {
          const differingMarks = differences.flatMap((id) => {
            const local = current.marks[id];
            const server = remote[id];
            return local && server && !pending[id] ? [{ id, local, server }] : [];
          });
          if (differingMarks.length) {
            nextConflict = { session, marks: differingMarks };
            for (const { id, local } of differingMarks) marks[id] = local;
            // Re-read this snapshot on relaunch if the choice has not been made.
            return { ...current, marks, pending };
          }
        }
        return { marks, pending, revision };
      });
      checkSyncAccount(account);
      if (nextConflict) {
        this.pendingConflict = nextConflict;
        changed();
        if (this.conflict(session)?.marks) await this.sendEdits(session, account, changed);
        return;
      }
      if (ignores) {
        await ignores.apply(session, account, answer);
        checkSyncAccount(account);
        coursesChanged();
      }
      if (checking) await finishChecks([category]);
      checkSyncAccount(account);
      if (this.answer === answer) this.answer = undefined;
      noteSyncApplied(account);
      if (remote && account.isCurrent()) changed();
    }
    await this.sendEdits(session, account, changed);
  }

  private async sendEdits(session: SchoolSession, account: SyncAccount, changed: () => void) {
    const { pending } = await this.store.readState(account.studentId, account.isCurrent);
    checkSyncAccount(account);
    for (const [id, edit] of Object.entries(pending)) {
      const mark = await this.send(session, account, Number(id), edit);
      checkSyncAccount(account);
      if (mark === undefined) continue;
      await this.store.update(account.studentId, (current) => {
        const latest = current.pending[id];
        if (!account.isCurrent() || latest?.editedAt !== edit.editedAt || latest.mark !== edit.mark) return;
        const pending = { ...current.pending };
        delete pending[id];
        return { ...current, pending, marks: withMark(current.marks, id, mark) };
      });
      checkSyncAccount(account);
      if (mark !== edit.mark) changed();
    }
  }

  private async send(session: SchoolSession, account: SyncAccount, id: number, edit: AssignmentMarkEdit) {
    const patch = () => this.client.request(account, `/sync/assignments/${id}/override`, {
      method: "PATCH", body: () => ({ local_status: edit.mark ?? "none", age_ms: editAge(edit.editedAt) }),
    });
    let reply: Awaited<ReturnType<typeof patch>>;
    try {
      reply = await patch();
    } catch (error) {
      if (!missingAssignment(error)) throw error;
      const assignment = await this.assignments.find(id, session);
      checkSyncAccount(account);
      if (!assignment) return;
      await this.client.request(account, "/sync/assignments/upload", {
        method: "POST", body: () => ({ assignments: [assignmentUpload(assignment)] }),
      });
      checkSyncAccount(account);
      try {
        reply = await patch();
      } catch (retryError) {
        if (missingAssignment(retryError)) return;
        throw retryError;
      }
    }
    checkSyncAccount(account);
    const mark = serverMark(reply.local_status);
    if (mark === undefined) throw new Error("Invalid TigerSync assignment mark reply");
    return mark;
  }
}
