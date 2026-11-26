import { createHash } from "node:crypto";
import type { Assignment, AssignmentError, AssignmentRefresh, AssignmentSnapshot } from "../../shared/assignments";
import type { LocalCache } from "../local-cache";
import type { PersonalCaches } from "../personal-caches";
import type { SchoolLogin } from "../school/school-login";
import { assignmentAttachments, isStoredAttachment, type StoredAttachment } from "./assignment-attachments";
import { relevantCourses, teachingTerm, teachingTermRoster } from "./assignment-courses";
import { assignmentDescription } from "./assignment-description";
import { assignmentError, AssignmentMoodleClient, AssignmentRequestError, record } from "./assignment-http";

type Session = NonNullable<ReturnType<SchoolLogin["getSession"]>>;
type StoredAssignment = Omit<Assignment, "attachments"> & { attachments?: StoredAttachment[] };

interface SavedAssignments {
  term: string;
  roster: string[];
  items: StoredAssignment[];
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function date(seconds: unknown) {
  return id(seconds) && seconds <= 8_640_000_000_000 ? seconds * 1000 : null;
}

function savedDate(value: unknown) {
  return value === null || (id(value) && value <= 8_640_000_000_000_000);
}

function validAssignment(item: unknown): item is StoredAssignment {
  if (!object(item)) return false;
  const { submission } = item;
  return id(item.id) && id(item.cmid) &&
    typeof item.title === "string" && typeof item.courseNo === "string" &&
    typeof item.courseName === "string" && savedDate(item.dueAt) && savedDate(item.cutoffAt) &&
    (item.description === undefined || typeof item.description === "string") &&
    (item.attachments === undefined || (Array.isArray(item.attachments) && item.attachments.every(isStoredAttachment))) &&
    object(submission) && (submission.status === "submitted" || submission.status === "unsubmitted") &&
    savedDate(submission.submittedAt) && savedDate(submission.extensionDueAt);
}

function validSnapshot(value: unknown): value is SavedAssignments {
  return object(value) && typeof value.term === "string" &&
    Array.isArray(value.roster) && value.roster.every((number) => typeof number === "string") &&
    Array.isArray(value.items) && value.items.every(validAssignment);
}

function assignmentRows(value: unknown, courses: ReturnType<typeof relevantCourses>) {
  const response = record(value);
  if (!Array.isArray(response.courses)) throw new AssignmentRequestError();
  const rows = new Map<number, StoredAssignment>();
  for (const entry of response.courses) {
    const { id: courseId, assignments } = record(entry);
    if (!id(courseId) || !Array.isArray(assignments)) throw new AssignmentRequestError();
    const course = courses.get(courseId);
    if (!course) continue;
    for (const entry of assignments) {
      const {
        id: assignmentId, cmid, name, duedate, cutoffdate, nosubmissions, intro, introformat, introattachments,
      } = record(entry);
      if (typeof nosubmissions === "number" && nosubmissions !== 0) continue;
      if (!id(assignmentId) || !id(cmid) || typeof name !== "string") throw new AssignmentRequestError();
      rows.set(assignmentId, {
        ...course, id: assignmentId, cmid, title: name,
        description: assignmentDescription(intro, introformat),
        attachments: assignmentAttachments(introattachments),
        dueAt: date(duedate), cutoffAt: date(cutoffdate), submission: null,
      });
    }
  }
  return [...rows.values()];
}

function parseSubmission(response: unknown): NonNullable<Assignment["submission"]> {
  const { lastattempt } = record(response);
  const attempt = lastattempt == null ? {} : record(lastattempt);
  const own = attempt.submission == null ? undefined : record(attempt.submission);
  const team = attempt.teamsubmission == null ? undefined : record(attempt.teamsubmission);
  const submitted = team?.status === "submitted" ? team : own?.status === "submitted" ? own : undefined;
  return {
    status: submitted ? "submitted" : "unsubmitted",
    submittedAt: date(submitted?.timemodified),
    extensionDueAt: date(attempt.extensionduedate),
  };
}

function withSubmission(row: StoredAssignment, submission: Assignment["submission"]): StoredAssignment {
  const extension = submission?.extensionDueAt ?? null;
  if (extension === null) return { ...row, submission };
  return {
    ...row,
    dueAt: Math.max(row.dueAt ?? 0, extension),
    cutoffAt: row.cutoffAt === null ? null : Math.max(row.cutoffAt, extension),
    submission,
  };
}

function snapshot(items: StoredAssignment[], lastUpdatedAt: string | null): AssignmentSnapshot {
  return {
    items: items.map(({ attachments, ...item }) => ({
      ...item, attachments: attachments?.map(({ id, name }) => ({ id, name })),
    })),
    lastUpdatedAt,
  };
}

export class Assignments {
  private readonly caches = new Map<string, LocalCache<SavedAssignments>>();
  private running?: { session: Session; refresh: Promise<AssignmentRefresh> };
  private readonly latest = new WeakMap<Session, StoredAssignment[]>();

  constructor(
    private readonly personalCaches: PersonalCaches,
    private readonly school: SchoolLogin,
    private readonly endpoints: { backend?: string; school?: string },
  ) {}

  async read(): Promise<AssignmentSnapshot | undefined> {
    const session = this.school.getSession();
    if (!session) return undefined;
    const saved = await this.cache(session.studentId).read();
    if (this.school.getSession() === session && saved) {
      return snapshot(saved.data.items, saved.lastUpdatedAt);
    }
  }

  async refresh(): Promise<AssignmentRefresh> {
    const session = this.school.getSession();
    if (this.running && this.running.session === session) return this.running.refresh;
    if (!session) return { error: "session-expired" };
    const refresh = this.fetchWithRenewal(session);
    this.running = { session, refresh };
    try {
      return await refresh;
    } finally {
      if (this.running?.refresh === refresh) this.running = undefined;
    }
  }

  async find(assignmentId: unknown, session: Session): Promise<StoredAssignment | undefined> {
    if (!id(assignmentId) || this.school.getSession() !== session) return undefined;
    const current = this.latest.get(session)?.find((item) => item.id === assignmentId);
    const item = current ?? (await this.cache(session.studentId).read())?.data.items.find(({ id }) => id === assignmentId);
    if (this.school.getSession() === session) return item;
  }

  private cache(studentId: string) {
    let cache = this.caches.get(studentId);
    if (!cache) {
      const account = createHash("sha256").update(studentId).digest("hex");
      cache = this.personalCaches.register(`assignments/${account}.json`, validSnapshot);
      this.caches.set(studentId, cache);
    }
    return cache;
  }

  private async fetchWithRenewal(session: Session): Promise<AssignmentRefresh> {
    const connection = session.connection;
    const result = await this.fetch(session, connection);
    if (!("error" in result) || result.error !== "session-expired") return result;
    try {
      const renewed = await this.school.renewSession(session, connection);
      return renewed ? this.fetch(session, renewed) : result;
    } catch (error) {
      return { error: assignmentError(error) };
    }
  }

  private async fetch(session: Session, connection: Session["connection"]): Promise<AssignmentRefresh> {
    try {
      const cache = this.cache(session.studentId);
      const previous = await cache.read();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const client = new AssignmentMoodleClient(connection.moodleToken.wstoken, this.endpoints.school);
      const [term, info] = await Promise.all([
        teachingTerm(this.endpoints.backend),
        client.call("core_webservice_get_site_info"),
      ]);
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const { userid } = record(info);
      if (!id(userid)) throw new AssignmentRequestError();
      const user = { userid: String(userid) };
      const [roster, enrolled] = await Promise.all([
        teachingTermRoster(connection.courseSelection, this.endpoints.school, term,
          previous?.data.term === term ? previous.data.roster : []),
        client.call("core_enrol_get_users_courses", { ...user, returnusercount: "0" }),
      ]);
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const courses = relevantCourses(enrolled, term, roster);
      const items = courses.size ? assignmentRows(await client.call("mod_assign_get_assignments", {
        ...Object.fromEntries([...courses.keys()].map((courseId, index) => [`courseids[${index}]`, String(courseId)])),
        "capabilities[0]": "mod/assign:submit",
      }), courses) : [];

      const previousRows = new Map(previous?.data.items.map((item) => [item.id, item]));
      let error: AssignmentError | undefined;
      // Bound concurrent status calls for large classes. A partial answer keeps known status.
      for (let start = 0; start < items.length; start += 6) {
        if (this.school.getSession() !== session) return { error: "session-expired" };
        const batch = items.slice(start, start + 6);
        const statuses = await Promise.allSettled(batch.map(async ({ id }) => parseSubmission(
          await client.call("mod_assign_get_submission_status", { ...user, assignid: String(id) }))));
        for (const [index, result] of statuses.entries()) {
          const item = batch[index];
          if (result.status === "fulfilled") {
            items[start + index] = withSubmission(item, result.value);
          } else {
            const kind = assignmentError(result.reason);
            if (!error || kind === "session-expired" || (kind === "unreachable" && error !== "session-expired")) {
              error = kind;
            }
            items[start + index] = withSubmission(item, previousRows.get(item.id)?.submission ?? null);
          }
        }
        if (error === "session-expired" || error === "unreachable") {
          for (let index = start + batch.length; index < items.length; index += 1) {
            const item = items[index];
            items[index] = withSubmission(item, previousRows.get(item.id)?.submission ?? null);
          }
          break;
        }
      }
      if (this.school.getSession() !== session) return { error: "session-expired" };
      if (error) {
        if (error !== "unreachable" || (!previous && !this.latest.has(session))) {
          this.latest.set(session, items);
        }
        return { error, snapshot: snapshot(items, previous?.lastUpdatedAt ?? null) };
      }
      await cache.write({ term, roster, items });
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const saved = await cache.read();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      this.latest.set(session, items);
      return { snapshot: snapshot(items, saved?.lastUpdatedAt ?? null) };
    } catch (error) {
      return { error: assignmentError(error) };
    }
  }
}
