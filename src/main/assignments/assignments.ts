import { net } from "electron";
import { semesterCode, type TeachingTerms } from "../calendar/teaching-terms";
import type { Assignment, AssignmentError, AssignmentRefresh, AssignmentSnapshot, CourseMoodleAssignment } from "../../shared/assignments";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin, SchoolSession } from "../school/school-login";
import type { SchoolTimetable } from "../timetable/timetable";
import { isSemester } from "../timetable/course-selection";
import type { TransientReads } from "../transient-reads";
import { relevantCourses } from "./assignment-courses";
import { assignmentError, AssignmentMoodleClient, AssignmentRequestError, record } from "./assignment-http";

export interface SavedAssignments {
  items: Assignment[];
  weeklyStarts?: Record<number, number>;
  moodleCourseIds?: Record<string, number>;
  semester?: string;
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

function validSubmission(value: unknown) {
  return object(value) && (value.status === "submitted" || value.status === "unsubmitted") &&
    savedDate(value.submittedAt) && savedDate(value.extensionDueAt);
}

export function isCourseAssignmentList(value: unknown): value is CourseMoodleAssignment[] {
  return Array.isArray(value) && value.every(item => object(item) && id(item.cmid) &&
    typeof item.title === "string" && savedDate(item.dueAt) &&
    (item.submission === null || validSubmission(item.submission)));
}

function validAssignment(item: unknown): item is Assignment {
  if (!object(item)) return false;
  const { submission } = item;
  return id(item.id) && id(item.cmid) &&
    typeof item.title === "string" && typeof item.courseNo === "string" &&
    typeof item.courseName === "string" && savedDate(item.dueAt) && savedDate(item.cutoffAt) &&
    validSubmission(submission);
}

export function isSavedAssignments(value: unknown): value is SavedAssignments {
  return object(value) &&
    (value.semester === undefined || isSemester(value.semester)) &&
    (value.moodleCourseIds === undefined || (object(value.moodleCourseIds) && Object.values(value.moodleCourseIds).every(id))) &&
    (value.weeklyStarts === undefined || (object(value.weeklyStarts) && Object.values(value.weeklyStarts).every(start => date(start) !== null))) &&
    Array.isArray(value.items) && value.items.every(validAssignment);
}

function assignmentRows(value: unknown, courses: ReturnType<typeof relevantCourses>["relevant"]) {
  const response = record(value);
  if (!Array.isArray(response.courses)) throw new AssignmentRequestError();
  const rows = new Map<number, Assignment>();
  for (const entry of response.courses) {
    const { id: courseId, assignments } = record(entry);
    if (!id(courseId) || !Array.isArray(assignments)) throw new AssignmentRequestError();
    const course = courses.get(courseId);
    if (!course) continue;
    for (const entry of assignments) {
      const { id: assignmentId, cmid, name, duedate, cutoffdate, nosubmissions } = record(entry);
      if (typeof nosubmissions === "number" && nosubmissions !== 0) continue;
      if (!id(assignmentId) || !id(cmid) || typeof name !== "string") throw new AssignmentRequestError();
      rows.set(assignmentId, {
        ...course, id: assignmentId, cmid, title: name, dueAt: date(duedate), cutoffAt: date(cutoffdate), submission: null,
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

function withSubmission(row: Assignment, submission: Assignment["submission"]): Assignment {
  const extension = submission?.extensionDueAt ?? null;
  if (extension === null) return { ...row, submission };
  return {
    ...row,
    dueAt: Math.max(row.dueAt ?? 0, extension),
    cutoffAt: row.cutoffAt === null ? null : Math.max(row.cutoffAt, extension),
    submission,
  };
}

function snapshot({ items, semester }: SavedAssignments, lastUpdatedAt: string | null): AssignmentSnapshot {
  return {
    semester,
    // Caches saved by earlier versions also hold assignment instructions and attachments, which stay out of the app.
    items: items.map(({ id, cmid, title, courseNo, courseName, dueAt, cutoffAt, submission }) => ({
      id, cmid, title, courseNo, courseName, dueAt, cutoffAt, submission,
    })),
    lastUpdatedAt,
  };
}

const isTransient = (error: unknown) => error instanceof AssignmentRequestError && error.transient;

export class Assignments {
  private running?: { session: SchoolSession; refresh: Promise<AssignmentRefresh>; controller: AbortController };
  private readonly enrollments = new WeakMap<SchoolSession, Pick<SavedAssignments, "moodleCourseIds" | "weeklyStarts">>();
  private readonly latest = new WeakMap<SchoolSession, SavedAssignments>();

  constructor(
    private readonly cache: (studentId: string) => LocalCache<SavedAssignments>,
    private readonly school: SchoolLogin,
    private readonly schoolOrigin: string | undefined,
    private readonly teachingTerms: TeachingTerms,
    private readonly timetable: SchoolTimetable,
    private readonly retry: TransientReads,
  ) {}

  async read(): Promise<AssignmentSnapshot | undefined> {
    const session = this.school.getSession();
    if (!session) return undefined;
    const saved = await this.cache(session.studentId).read();
    if (!saved || this.school.getSession() !== session) return undefined;
    return snapshot(saved.data, saved.lastUpdatedAt);
  }

  async refresh(): Promise<AssignmentRefresh> {
    const session = this.school.getSession();
    if (this.running && this.running.session === session) return this.running.refresh;
    if (!session) return { error: "session-expired" };
    this.running?.controller.abort();
    const controller = new AbortController();
    const refresh = this.fetchWithRenewal(session, controller.signal);
    this.running = { session, refresh, controller };
    try {
      return await refresh;
    } finally {
      controller.abort();
      if (this.running?.refresh === refresh) this.running = undefined;
    }
  }

  async forCourse(courseId: number, session: SchoolSession) {
    const connection = session.connection ?? await this.school.renewSession(session);
    if (!connection || this.school.getSession() !== session) throw new AssignmentRequestError("session-expired");
    const read = (current: NonNullable<SchoolSession["connection"]>) =>
      new AssignmentMoodleClient(current.moodleToken.wstoken, this.schoolOrigin).call("mod_assign_get_assignments", {
        "courseids[0]": String(courseId), "capabilities[0]": "mod/assign:submit",
      });
    const result = await read(connection).catch(async error => {
      if (assignmentError(error) !== "session-expired") throw error;
      const renewed = await this.school.renewMoodleSession(session, connection);
      if (!renewed || this.school.getSession() !== session) throw new AssignmentRequestError("session-expired");
      return read(renewed);
    });
    if (this.school.getSession() !== session) throw new AssignmentRequestError("session-expired");
    const { courses } = record(result);
    if (!Array.isArray(courses)) throw new AssignmentRequestError();
    const course = courses.map(record).find(entry => entry.id === courseId);
    if (!course) return [];
    if (!Array.isArray(course.assignments)) throw new AssignmentRequestError();
    const saved = this.latest.get(session) ?? (await this.cache(session.studentId).read())?.data;
    if (this.school.getSession() !== session) throw new AssignmentRequestError("session-expired");
    const listed = new Map(saved?.items.map(item => [item.id, item]));
    return course.assignments.map(entry => {
      const { id: assignmentId, cmid, name, duedate } = record(entry);
      if (!id(assignmentId) || !id(cmid) || typeof name !== "string") throw new AssignmentRequestError();
      const submission = listed.get(assignmentId)?.submission ?? null;
      const dueAt = date(duedate);
      const extension = submission?.extensionDueAt;
      return { cmid, title: name, submission, dueAt: extension ? Math.max(extension, dueAt ?? 0) : dueAt };
    });
  }

  async courseIds(session: SchoolSession) {
    return this.enrollments.get(session)?.moodleCourseIds ?? (await this.cache(session.studentId).read())?.data.moodleCourseIds ?? {};
  }

  async weeklyStart(session: SchoolSession, courseId: number) {
    const enrollment = this.enrollments.get(session) ?? (await this.cache(session.studentId).read())?.data;
    return enrollment?.weeklyStarts?.[courseId];
  }

  async find(assignmentId: unknown, session: SchoolSession): Promise<Assignment | undefined> {
    return (await this.findWithSemester(assignmentId, session))?.item;
  }

  async findWithSemester(assignmentId: unknown, session: SchoolSession) {
    if (!id(assignmentId) || this.school.getSession() !== session) return undefined;
    const current = this.latest.get(session);
    const currentItem = current?.items.find(({ id }) => id === assignmentId);
    if (currentItem) return { item: currentItem, semester: current?.semester };
    const saved = (await this.cache(session.studentId).read())?.data;
    const item = saved?.items.find(({ id }) => id === assignmentId);
    if (item && this.school.getSession() === session) return { item, semester: saved?.semester };
  }

  clear(session: SchoolSession | undefined) {
    if (session) {
      this.latest.delete(session);
      this.enrollments.delete(session);
    }
    if (this.running && this.running.session === session) {
      this.running.controller.abort();
      this.running = undefined;
    }
  }

  private async fetchWithRenewal(session: SchoolSession, signal: AbortSignal): Promise<AssignmentRefresh> {
    try {
      await this.retry.run(() => {
        if (!net.isOnline()) throw new AssignmentRequestError("unreachable", true);
      }, { signal, isTransient });
      const beforeRenewal = this.school.storedPasswordPostSnapshot();
      const hadStoredPasswordPost = () => {
        const current = this.school.storedPasswordPostSnapshot();
        return beforeRenewal.pending || current.count !== beforeRenewal.count;
      };
      const existing = session.connection;
      const connection = existing ?? await this.school.renewSession(session);
      signal.throwIfAborted();
      if (!connection || this.school.getSession() !== session) return { error: "session-expired" };
      const result = await this.fetch(session, connection, signal, !existing && hadStoredPasswordPost());
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      if (!("error" in result) || result.error !== "session-expired") return result;
      const renewed = await this.school.renewMoodleSession(session, connection);
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      return renewed ? this.fetch(session, renewed, signal, hadStoredPasswordPost()) : result;
    } catch (error) {
      return { error: assignmentError(error) };
    }
  }

  private async fetch(
    session: SchoolSession, connection: NonNullable<SchoolSession["connection"]>, signal: AbortSignal, postedDuringRenewal: boolean,
  ): Promise<AssignmentRefresh> {
    try {
      const cache = this.cache(session.studentId);
      const previous = await cache.read();
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const client = new AssignmentMoodleClient(connection.moodleToken.wstoken, this.schoolOrigin, { classifyTransient: true });
      const read = (operation: Parameters<typeof client.call>[0], fields?: Record<string, string>) =>
        this.retry.run(() => client.call(operation, fields, signal), {
          signal,
          isTransient,
          passwordPosts: () => {
            const posts = this.school.storedPasswordPostSnapshot();
            return { ...posts, pending: posts.pending || postedDuringRenewal };
          },
        });
      const [term, info] = await Promise.all([
        this.teachingTerms.current(),
        read("core_webservice_get_site_info"),
      ]);
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const { userid } = record(info);
      if (!id(userid)) throw new AssignmentRequestError();
      const user = { userid: String(userid) };
      const [timetable, enrolled] = await Promise.all([
        this.timetable.readCached(),
        read("core_enrol_get_users_courses", { ...user, returnusercount: "0" }),
      ]);
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const roster = timetable && semesterCode(timetable.data.semester) === term
        ? timetable.data.courses.map(({ courseNo }) => courseNo) : [];
      const { relevant: courses, moodleCourseIds, weeklyStarts } = relevantCourses(enrolled, term, roster);
      this.enrollments.set(session, { moodleCourseIds, weeklyStarts });
      const items = courses.size ? assignmentRows(await read("mod_assign_get_assignments", {
        ...Object.fromEntries([...courses.keys()].map((courseId, index) => [`courseids[${index}]`, String(courseId)])),
        "capabilities[0]": "mod/assign:submit",
      }), courses) : [];
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };

      const previousRows = new Map(previous?.data.items.map((item) => [item.id, item]));
      let error: AssignmentError | undefined;
      // Bound concurrent status calls for large classes. A partial answer keeps known status.
      for (let start = 0; start < items.length; start += 6) {
        if (this.school.getSession() !== session) return { error: "session-expired" };
        const batch = items.slice(start, start + 6);
        const statuses = await Promise.allSettled(batch.map(async ({ id }) => parseSubmission(
          await client.call("mod_assign_get_submission_status", { ...user, assignid: String(id) }, signal))));
        signal.throwIfAborted();
        if (this.school.getSession() !== session) return { error: "session-expired" };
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
      const data = { items, semester: term, moodleCourseIds, weeklyStarts };
      if (error) {
        if (error !== "unreachable" || (!previous && !this.latest.has(session))) {
          this.latest.set(session, data);
        }
        return { error, snapshot: snapshot(data, previous?.lastUpdatedAt ?? null) };
      }
      await cache.write(data);
      signal.throwIfAborted();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      const saved = await cache.read();
      if (this.school.getSession() !== session) return { error: "session-expired" };
      signal.throwIfAborted();
      this.latest.set(session, data);
      return { snapshot: snapshot(data, saved?.lastUpdatedAt ?? null) };
    } catch (error) {
      return { error: assignmentError(error) };
    }
  }
}
