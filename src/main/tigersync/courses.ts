import {
  courseDisplayNameLimit, courseOverrideKey, type CourseLanguage, type CourseOverride, type CourseOverrideField,
  type CourseOverrides,
} from "../../shared/course-overrides";
import { periods, weekdays, type CachedTimetable, type TimetableCourse } from "../../shared/timetable";
import { syncEnabled, type TigerSyncCategory, type TigerSyncConflict, type TigerSyncPreferences } from "../../shared/tigersync";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin } from "../school/school-login";
import { courseNumberPattern, isRecord, isSemester } from "../timetable/course-selection";
import type { LocalCourseOverrides } from "../timetable/course-overrides";
import type { SchoolTimetable } from "../timetable/timetable";
import { isOwnedTimetable, timetableOwner } from "../timetable/timetable-cache";
import { editAge, isRevision, TigerSyncError, type SyncAccount, type TigerSyncClient } from "./client";

type SchoolSession = NonNullable<ReturnType<SchoolLogin["getSession"]>>;
type Field = CourseLanguage | "color";
const fields = ["en", "zh", "color"] as const;

interface RemoteTerm {
  courses: TimetableCourse[];
  hidden: string[];
  dropped: Record<string, number>;
}

interface CourseProgress {
  owner: string;
  revision?: number;
  terms: Record<string, RemoteTerm>;
  serverRosterFor?: string;
  synced?: TigerSyncCategory[];
}

export function isCourseProgress(value: unknown): value is CourseProgress {
  return isRecord(value) && typeof value.owner === "string" && isRecord(value.terms) &&
    (value.revision === undefined || isRevision(value.revision)) &&
    Object.entries(value.terms).every(([semester, term]) => isRecord(term) &&
      isOwnedTimetable({ owner: value.owner, timetable: { semester, courses: term.courses } }) &&
      Array.isArray(term.hidden) && term.hidden.every((number: unknown) => typeof number === "string") &&
      isRecord(term.dropped) && Object.values(term.dropped).every((stamp) => typeof stamp === "number"));
}

function rosterUpload({ data: { semester, courses } }: CachedTimetable) {
  return {
    roster_terms: [semester],
    courses: courses.map(({ courseNo, schoolName, meetings }) => {
      const schedule_json: Record<string, string[]> = {};
      const classroom_map: Record<string, string> = {};
      for (const { weekday, period, room } of meetings) {
        const day = weekdays.indexOf(weekday) + 1;
        (schedule_json[day] ??= []).push(period);
        if (room) classroom_map[`${day}-${period}`] = room;
      }
      return { semester, course_no: courseNo, course_name: schoolName, schedule_json, classroom_map };
    }),
  };
}

function rosterMembership(timetable: CachedTimetable) {
  return JSON.stringify([timetable.data.semester, timetable.data.courses.map(({ courseNo }) => courseNo).sort()]);
}

function courseIdentity(value: unknown) {
  if (typeof value !== "string") return undefined;
  const [prefix, semester, courseNo, ...rest] = value.split(":");
  if (prefix === "client" && rest.length === 0 && isSemester(semester) && courseNumberPattern.test(courseNo ?? "")) {
    return { semester, courseNo };
  }
}

function rowKey(row: Record<string, unknown>) {
  if (courseIdentity(row.course_key)) return row.course_key as string;
  if (isSemester(row.semester) && typeof row.course_no === "string" && courseNumberPattern.test(row.course_no)) {
    return courseOverrideKey(row.semester, row.course_no);
  }
}

function parseRoster(rows: unknown[], tombstones: unknown[]) {
  const terms: Record<string, RemoteTerm> = {};
  function term(semester: string) {
    return terms[semester] ??= { courses: [], hidden: [], dropped: {} };
  }

  for (const row of rows) {
    if (!isRecord(row)) throw new Error("Invalid TigerSync course");
    const identity = courseIdentity(rowKey(row));
    if (!identity) continue;
    const { semester, courseNo } = identity;
    const roster = term(semester);
    if (row.enrollment_status === "dropped" && row.source !== "user_added") {
      roster.dropped[courseNo] = (typeof row.updated_at === "string" && Date.parse(row.updated_at)) || Date.now();
      continue;
    }
    const schoolName = typeof row.course_name === "string" && row.course_name.trim() ? row.course_name : courseNo;
    const schedule = isRecord(row.schedule_json) ? row.schedule_json : {};
    const rooms = isRecord(row.classroom_map) ? row.classroom_map : {};
    const meetings = weekdays.flatMap((weekday, index) => {
      const day = index + 1;
      const slots = schedule[day];
      if (!Array.isArray(slots)) return [];
      return slots.flatMap((period: unknown) => {
        if (typeof period !== "string" || !Object.hasOwn(periods, period)) return [];
        const room = rooms[`${day}-${period}`];
        return [{ weekday, period, room: typeof room === "string" ? room : typeof row.classroom === "string" ? row.classroom : "" }];
      });
    });
    roster.courses.push({ courseNo, schoolName, meetings });
  }

  for (const row of tombstones) {
    if (!isRecord(row)) throw new Error("Invalid TigerSync course tombstone");
    const identity = courseIdentity(rowKey(row));
    if (identity && (row.kind === "hide" || row.kind === "reset")) {
      term(identity.semester).hidden.push(identity.courseNo);
    }
  }
  return terms;
}

function fieldOf(course: CourseOverride | undefined, field: Field) {
  return field === "color" ? course?.color : course?.names[field];
}

function setField(course: CourseOverride, field: Field, value: CourseOverrideField) {
  if (field === "color") course.color = value;
  else course.names[field] = value;
}

function readServerField(row: Record<string, unknown>, field: Field, fallback: string): CourseOverrideField | undefined {
  const names = isRecord(row.custom_names) ? row.custom_names : {};
  const nameClocks = isRecord(row.custom_names_hlc) ? row.custom_names_hlc : {};
  const raw = field === "color" ? row.color_hex : names[field];
  const clock = field === "color" ? row.color_hex_hlc : nameClocks[field];
  const editedAt = isRevision(clock) && clock <= 8_640_000_000_000_000
    ? new Date(Math.floor(clock / 1000)).toISOString() : fallback;
  if (raw === "" || raw === null) return { value: null, editedAt, synced: true };
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (field === "color") {
    if (!/^#[a-f\d]{6}$/i.test(value)) return undefined;
    return { value: value.toLowerCase(), editedAt, synced: true };
  }
  if (value.length > courseDisplayNameLimit || !value || /[\r\n]/.test(value)) return undefined;
  return { value, editedAt, synced: true };
}

function enabled(preferences: TigerSyncPreferences, field: Field) {
  return syncEnabled(preferences, categoryOf(field));
}

function categoryOf(field: Field) {
  return field === "color" ? "sync_course_colors" : "sync_course_names";
}

function findConflicts(
  local: CourseOverrides, pulled: CourseOverrides, checked: TigerSyncCategory[],
  timetable: CachedTimetable | undefined, terms: Record<string, RemoteTerm>,
): TigerSyncConflict {
  const categories = new Set<TigerSyncCategory>();
  for (const key of new Set([...Object.keys(local), ...Object.keys(pulled)])) {
    for (const field of fields) {
      const category = categoryOf(field);
      const localValue = fieldOf(local[key], field)?.value ?? null;
      const remoteValue = fieldOf(pulled[key], field)?.value ?? null;
      if (checked.includes(category) && localValue !== remoteValue &&
          (field !== "color" || remoteValue !== null)) categories.add(category);
    }
  }
  let localOnlyCourses = 0;
  let serverOnlyCourses = 0;
  if (timetable && checked.includes("sync_courses")) {
    const { semester, courses } = timetable.data;
    const localNos = new Set(courses.map(({ courseNo }) => courseNo));
    const serverNos = new Set(terms[semester]?.courses.map(({ courseNo }) => courseNo));
    if (localNos.size && serverNos.size) {
      localOnlyCourses = [...localNos].filter((number) => !serverNos.has(number)).length;
      serverOnlyCourses = [...serverNos].filter((number) => !localNos.has(number)).length;
      if (localOnlyCourses || serverOnlyCourses) categories.add("sync_courses");
    }
  }
  return { categories: [...categories], localOnlyCourses, serverOnlyCourses };
}

export class CourseSync {
  private upload?: { session: SchoolSession; digest: string };
  private schoolRead?: { session: SchoolSession; snapshot: CachedTimetable };
  private pending?: { session: SchoolSession; conflict: TigerSyncConflict };
  private answer?: { session: SchoolSession; keepLocal: boolean; categories: TigerSyncCategory[] };

  constructor(
    private readonly client: TigerSyncClient,
    private readonly timetable: SchoolTimetable,
    private readonly overrides: LocalCourseOverrides,
    private readonly progress: LocalCache<CourseProgress>,
  ) {}

  noteSchoolRefresh(session: SchoolSession, snapshot: CachedTimetable) {
    this.schoolRead = { session, snapshot };
  }

  conflict(session: SchoolSession) {
    return this.pending?.session === session ? this.pending.conflict : undefined;
  }

  resolve(session: SchoolSession, keepLocal: boolean) {
    const conflict = this.conflict(session);
    if (!conflict) return;
    this.answer = { session, keepLocal, categories: conflict.categories };
    this.pending = undefined;
  }

  resetConflict() {
    this.pending = undefined;
    this.answer = undefined;
  }

  clear() {
    this.resetConflict();
    this.upload = undefined;
    this.schoolRead = undefined;
  }

  async readTimetable(studentId: string): Promise<CachedTimetable | undefined> {
    const school = await this.timetable.readCached();
    const saved = await this.progress.read();
    if (saved?.data.owner !== timetableOwner(studentId)) return school;
    const semester = school?.data.semester ?? Object.keys(saved.data.terms).sort().at(-1);
    const term = semester && saved.data.terms[semester];
    if (!semester || !term) return school;

    const available = new Map(term.courses.map((course) => [course.courseNo, course]));
    const localCourses = school && saved.data.serverRosterFor !== rosterMembership(school) ? school.data.courses : [];
    for (const course of localCourses) {
      const dropped = term.dropped[course.courseNo];
      if (dropped !== undefined && school && Date.parse(school.lastUpdatedAt) <= dropped + 120_000) continue;
      const remote = available.get(course.courseNo);
      available.set(course.courseNo, course.meetings.length === 0 && remote
        ? { ...course, meetings: remote.meetings } : course);
    }
    for (const course of term.hidden) available.delete(course);
    return { data: { semester, courses: [...available.values()] }, lastUpdatedAt: school?.lastUpdatedAt ?? saved.lastUpdatedAt };
  }

  async sync(
    session: SchoolSession, account: SyncAccount, preferences: TigerSyncPreferences, changed: () => void,
    reenabled: TigerSyncCategory[],
    finishChecks: (checked: TigerSyncCategory[]) => Promise<void>,
  ) {
    if (!syncEnabled(preferences, "sync_courses")) return;
    const pending = this.conflict(session);
    if (pending) {
      const available = { ...preferences };
      for (const category of pending.categories) available[category] = false;
      await this.sendEdits(session, account, available, changed);
      return;
    }
    const isCurrent = () => !account.signal.aborted;
    const owner = timetableOwner(session.studentId);
    const saved = (await this.progress.read())?.data;
    const previous = saved?.owner === owner ? saved : undefined;
    const categories = (["sync_courses", "sync_course_names", "sync_course_colors"] as const)
      .filter((category) => syncEnabled(preferences, category));
    const checked = categories.filter((category) => reenabled.includes(category));
    let pull = await this.client.pull(account, previous?.revision,
      (change) => change.entity_type === "course" || change.entity_type === "course_override");
    if (checked.length && !pull.snapshot) pull = await this.client.pull(account, undefined, () => true);
    const { revision, snapshot } = pull;
    let serverRosterFor = previous?.serverRosterFor;

    if (snapshot) {
      if (!Array.isArray(snapshot.courses) || !Array.isArray(snapshot.course_overrides) ||
          (snapshot.course_tombstones !== undefined && !Array.isArray(snapshot.course_tombstones))) {
        throw new Error("Invalid TigerSync course snapshot");
      }
      const terms = parseRoster(snapshot.courses, snapshot.course_tombstones ?? []);
      const pulled: CourseOverrides = {};
      const receivedAt = new Date().toISOString();
      for (const row of snapshot.course_overrides as unknown[]) {
        if (!isRecord(row)) throw new Error("Invalid TigerSync course override");
        const key = rowKey(row);
        if (!key) continue;
        const course: CourseOverride = { names: {} };
        for (const field of fields) {
          const value = readServerField(row, field, receivedAt);
          if (value) setField(course, field, value);
        }
        pulled[key] = course;
      }
      const answer = this.answer?.session === session ? this.answer : undefined;
      const priorChecks = checked.filter((category) => previous?.synced?.includes(category));
      if (priorChecks.length && !answer) {
        const local = await this.overrides.read();
        const localTimetable = await this.readTimetable(session.studentId);
        account.signal.throwIfAborted();
        const conflict = findConflicts(local, pulled, priorChecks, localTimetable, terms);
        if (conflict.categories.length) {
          this.pending = { session, conflict };
          changed();
          return;
        }
      }
      if (answer?.categories.includes("sync_courses")) {
        const school = await this.timetable.readCached();
        if (school && answer.keepLocal) {
          const remote = terms[school.data.semester];
          const local = await this.readTimetable(session.studentId);
          if (remote && local) {
            await this.keepLocalRoster(account, local, remote);
            const localNos = new Set(local.data.courses.map(({ courseNo }) => courseNo));
            terms[school.data.semester] = {
              courses: local.data.courses,
              dropped: {},
              hidden: remote.courses.map(({ courseNo }) => courseNo).filter((number) => !localNos.has(number)),
            };
          }
        }
        serverRosterFor = !answer.keepLocal && school ? rosterMembership(school) : undefined;
      }
      await this.overrides.update(session, isCurrent, (courses) => {
        for (const key of new Set([...Object.keys(courses), ...Object.keys(pulled)])) {
          const course = courses[key] ??= { names: {} };
          for (const field of fields) {
            if (!enabled(preferences, field)) continue;
            const local = fieldOf(course, field);
            const value = fieldOf(pulled[key], field);
            if (answer?.categories.includes(categoryOf(field))) {
              if (answer.keepLocal && (local?.value ?? null) !== (value?.value ?? null)) {
                setField(course, field, { value: local?.value ?? null, editedAt: receivedAt });
              } else {
                setField(course, field, value ?? { value: null, editedAt: receivedAt, synced: true });
              }
            } else if (value && (!local || local.synced)) {
              setField(course, field, value);
            } else if (!value && local?.synced) {
              setField(course, field, { value: null, editedAt: receivedAt, synced: true });
            }
          }
        }
      });
      account.signal.throwIfAborted();
      const synced = [...new Set([...previous?.synced ?? [], ...categories])];
      await this.progress.write({ owner, revision: answer?.keepLocal ? undefined : revision, terms, synced, serverRosterFor });
      if (checked.length) await finishChecks(checked);
      if (this.answer === answer) this.answer = undefined;
      if (isCurrent()) changed();
    } else if (previous && revision !== previous.revision) {
      account.signal.throwIfAborted();
      await this.progress.write({ ...previous, revision });
    }

    const school = this.schoolRead?.session === session ? this.schoolRead.snapshot : undefined;
    if (school && rosterMembership(school) !== serverRosterFor) {
      const upload = rosterUpload(school);
      const digest = JSON.stringify(upload);
      const requested = Array.isArray(snapshot?.roster_requests) && snapshot.roster_requests.includes(school.data.semester);
      if (requested || this.upload?.session !== session || this.upload.digest !== digest) {
        await this.client.request(account, "/sync/courses/upload", { method: "POST", body: () => upload });
        this.upload = { session, digest };
      }
    }
    await this.sendEdits(session, account, preferences, changed);
  }

  private async keepLocalRoster(account: SyncAccount, local: CachedTimetable, remote: RemoteTerm) {
    const localNos = new Set(local.data.courses.map(({ courseNo }) => courseNo));
    const remoteNos = new Set(remote.courses.map(({ courseNo }) => courseNo));
    const upload = rosterUpload(local);
    const adds = [...localNos].filter((number) => !remoteNos.has(number));
    for (let start = 0; start < adds.length; start += 50) {
      await this.client.request(account, "/sync/courses/upload", {
        method: "POST",
        body: () => ({
          courses: upload.courses,
          adds: adds.slice(start, start + 50).map((number) =>
            ({ course_key: courseOverrideKey(local.data.semester, number), age_ms: 0 })),
        }),
      });
    }
    for (const number of remoteNos) {
      if (localNos.has(number)) continue;
      const key = encodeURIComponent(courseOverrideKey(local.data.semester, number));
      await this.client.request(account, `/sync/courses/${key}?kind=hide&age_ms=0`, { method: "DELETE" });
    }
  }

  private async sendEdits(
    session: SchoolSession, account: SyncAccount, preferences: TigerSyncPreferences, changed: () => void,
  ) {
    account.signal.throwIfAborted();
    const courses = await this.overrides.read();
    for (const [key, course] of Object.entries(courses)) {
      for (const field of fields) {
        const edit = fieldOf(course, field);
        if (!edit || edit.synced || !enabled(preferences, field)) continue;
        try {
          const reply = await this.client.request(account, `/sync/courses/${encodeURIComponent(key)}/override`, {
            method: "PATCH",
            body: () => ({
              ...(field === "color" ? { color_hex: edit.value ?? "" } : { custom_name: edit.value ?? "", locale: field }),
              age_ms: editAge(edit.editedAt),
            }),
          });
          if (!Array.isArray(reply.applied)) throw new Error("Invalid TigerSync override response");
          const winner = readServerField(reply, field, edit.editedAt) ??
            { value: null, editedAt: edit.editedAt, synced: true };
          await this.overrides.update(session, () => !account.signal.aborted, (latest) => {
            const current = fieldOf(latest[key], field);
            if (current?.editedAt === edit.editedAt && current.value === edit.value && !current.synced) {
              setField(latest[key], field, winner);
            }
          });
          if (!account.signal.aborted) changed();
        } catch (error) {
          if (!(error instanceof TigerSyncError && error.status === 404 && error.code === "course_not_found")) throw error;
          // A historical course may not have its base row yet. Retry after a later roster upload.
          this.upload = undefined;
        }
      }
    }
  }
}
