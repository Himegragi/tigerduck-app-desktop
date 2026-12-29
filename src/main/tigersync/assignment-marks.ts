import type { AssignmentPersonalMark, AssignmentPersonalMarks } from "../../shared/assignment-personal-marks";
import { isAssignmentComplete, type Assignment } from "../../shared/assignments";
import type { TigerSyncCategory } from "../../shared/tigersync";
import { AssignmentPersonalMarkStore, isIgnoredMark, withMark, type AssignmentMarkEdit } from "../assignments/assignment-personal-marks";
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

function serverMark(value: unknown): AssignmentPersonalMark | null | undefined {
  if (value === "none") return null;
  if (isIgnoredMark(value)) return "archived";
}

function snapshotMarks(snapshot: Record<string, unknown>) {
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
    if (stamp < previous) continue;
    stamps.set(id, stamp);
    if (mark === null) delete marks[id];
    else marks[id] = mark;
  }
  return { marks, known: new Set(stamps.keys()) };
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

export class AssignmentMarkSync {
  private pendingConflict?: SchoolSession;
  private answer?: { session: SchoolSession; keepLocal: boolean; answeredAt: string };

  constructor(
    private readonly client: TigerSyncClient,
    private readonly assignments: Assignments,
    private readonly store: AssignmentPersonalMarkStore,
  ) {}

  /** Only re-enabling assignment sync can require a choice between two sets of ignores. */
  conflict(session: SchoolSession) {
    return this.pendingConflict === session;
  }

  resolve(session: SchoolSession, keepLocal: boolean) {
    if (!this.conflict(session)) return;
    this.answer = { session, keepLocal, answeredAt: new Date().toISOString() };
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
    if (this.conflict(session)) return;
    const previous = await this.store.readState(account.studentId, account.isCurrent);
    checkSyncAccount(account);
    const checking = reenabled.includes(category);
    const answer = this.answer?.session === session ? this.answer : undefined;
    const { revision, snapshot } = await this.client.pullForConflict(account, previous.revision,
      ({ entity_type }) => entity_type === "assignment_override" || entity_type === "assignment", checking || !!answer);
    checkSyncAccount(account);
    if (snapshot || revision !== previous.revision) {
      const overrides = snapshot && snapshotMarks(snapshot);
      const ignores = checking && snapshot ? await courses.checkAssignmentIgnores(snapshot, account) : undefined;
      // A legacy snapshot cannot settle either half of the joint check. Keep the
      // saved check (and any answer) so the next pass reads even the same revision.
      if (checking && !ignores) return "deferred";
      let needsChoice = false;
      checkSyncAccount(account);
      await this.store.update(account.studentId, (current) => {
        if (!account.isCurrent()) return;
        if (!overrides) return { ...current, revision };
        const remote = overrides.marks;
        const ids = new Set([...Object.keys(remote), ...Object.keys(current.marks)]);
        const differences = [...ids].map(Number).filter((id) => remote[id] !== current.marks[id]);
        if (checking && !answer && (differences.length || ignores?.differ)) {
          needsChoice = true;
          return;
        }
        const marks = { ...remote };
        const pending = { ...current.pending };
        if (answer?.keepLocal) {
          for (const id of differences) {
            if (!pending[id] || pending[id].editedAt <= answer.answeredAt) {
              pending[id] = { mark: current.marks[id] ?? null, editedAt: answer.answeredAt };
            }
          }
        } else if (answer) {
          for (const [id, edit] of Object.entries(pending)) {
            if (edit.editedAt <= answer.answeredAt) delete pending[id];
          }
        }
        // A pre-sync mark has no edit time. Keep it locally until an explicit server
        // value (including none), a new edit or a re-enable decision supersedes it.
        const legacy = current.revision === undefined ? Object.keys(current.marks) : current.localOnly;
        const localOnly = answer ? undefined : legacy?.filter((id) => !pending[id] && !overrides.known.has(Number(id)));
        for (const id of localOnly ?? []) marks[Number(id)] = "archived";
        for (const [id, { mark }] of Object.entries(pending)) {
          if (mark === null) delete marks[Number(id)];
          else marks[Number(id)] = mark;
        }
        return { marks, pending, revision, localOnly: localOnly?.length ? localOnly : undefined };
      });
      checkSyncAccount(account);
      if (needsChoice) {
        this.pendingConflict = session;
        changed();
        return;
      }
      if (ignores) {
        await ignores.apply(session, answer);
        checkSyncAccount(account);
        coursesChanged();
      }
      if (checking) await finishChecks([category]);
      checkSyncAccount(account);
      if (this.answer === answer) this.answer = undefined;
      noteSyncApplied(account);
      if (overrides && account.isCurrent()) changed();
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
