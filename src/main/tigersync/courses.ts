import { accountCacheKey } from "../account-cache-key";
import {
  courseOverrideKey, type CourseLanguage, type CourseOverride, type CourseOverrideField,
  type CourseOverrides,
} from "../../shared/course-overrides";
import { periods, weekdays, type CachedTimetable, type TimetableCourse } from "../../shared/timetable";
import { syncEnabled, type TigerSyncCategory, type TigerSyncConflict, type TigerSyncPreferences } from "../../shared/tigersync";
import type { LocalCache } from "../local-cache";
import type { SchoolSession } from "../school/school-login";
import { courseNumberPattern, isRecord, isSemester } from "../timetable/course-selection";
import { isCourseColor, isCourseDisplayName, type LocalCourseOverrides } from "../timetable/course-overrides";
import type { ManualCourses } from "../timetable/manual-courses";
import type { SchoolTimetable } from "../timetable/timetable";
import { isOwnedTimetable } from "../timetable/timetable-cache";
import {
  checkSyncAccount, editAge, isRevision, TigerSyncError, TigerSyncTransportError, type SyncAccount,
  type TigerSyncClient,
} from "./client";

import { noteSyncApplied } from "./sync-apply-report";
import type { SyncPass } from "./sync-pass";

interface RemoteTerm {
  courses: TimetableCourse[];
  hidden: string[];
  dropped: Record<string, number>;
}

interface CourseProgress {
  owner: string;
  revision?: number;
  courseIgnoresRead?: true;
  courseRowIds?: Record<string, number>;
  manualDeletesReconciled?: true;
  terms: Record<string, RemoteTerm>;
  serverRosterFor?: string;
  synced?: TigerSyncCategory[];
}

export function isCourseProgress(value: unknown): value is CourseProgress {
  return isRecord(value) && typeof value.owner === "string" && isRecord(value.terms) &&
    (value.revision === undefined || isRevision(value.revision)) &&
    (value.courseIgnoresRead === undefined || value.courseIgnoresRead === true) &&
    (value.courseRowIds === undefined ||
      (isRecord(value.courseRowIds) && Object.values(value.courseRowIds).every(Number.isSafeInteger))) &&
    (value.manualDeletesReconciled === undefined || value.manualDeletesReconciled === true) &&
    Object.entries(value.terms).every(([semester, term]) => isRecord(term) &&
      isOwnedTimetable({ owner: value.owner, timetable: { semester, courses: term.courses } }) &&
      Array.isArray(term.hidden) && term.hidden.every((number: unknown) => typeof number === "string") &&
      isRecord(term.dropped) && Object.values(term.dropped).every((stamp) => typeof stamp === "number"));
}

function courseUpload(semester: string, { courseNo, schoolName, meetings }: TimetableCourse) {
  const schedule_json: Record<string, string[]> = {};
  const classroom_map: Record<string, string> = {};
  for (const { weekday, period, room } of meetings) {
    const day = weekdays.indexOf(weekday) + 1;
    (schedule_json[day] ??= []).push(period);
    if (room) classroom_map[`${day}-${period}`] = room;
  }
  return { semester, course_no: courseNo, course_name: schoolName, schedule_json, classroom_map };
}

function rosterUpload({ data: { semester, courses } }: CachedTimetable) {
  return { roster_terms: [semester], courses: courses.map(course => courseUpload(semester, course)) };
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

function courseSnapshot(snapshot: Record<string, unknown>, seen: Record<string, number> = {}) {
  if (!Array.isArray(snapshot.courses) || !Array.isArray(snapshot.course_overrides)) {
    throw new Error("Invalid TigerSync course snapshot");
  }
  const semesters = new Set<string>();
  const listed = new Set<string>();
  const rowIds: Record<string, number> = {};
  const survivingTerms = new Set<string>();
  for (const row of snapshot.courses as unknown[]) {
    if (!isRecord(row)) throw new Error("Invalid TigerSync course");
    const key = rowKey(row);
    const identity = courseIdentity(key);
    if (!key || !identity) continue;
    semesters.add(identity.semester);
    listed.add(key);
    if (typeof row.id === "number" && Number.isSafeInteger(row.id)) {
      rowIds[key] = row.id;
      if (seen[key] === row.id) survivingTerms.add(identity.semester);
    }
  }
  const overrides = new Map<string, Record<string, unknown>>();
  const ignored = new Set<string>();
  let complete = true;
  for (const row of snapshot.course_overrides as unknown[]) {
    if (!isRecord(row)) throw new Error("Invalid TigerSync course override");
    if (typeof row.ignore_assignments !== "boolean") complete = false;
    const key = rowKey(row);
    if (!key) continue;
    overrides.set(key, row);
    if (row.ignore_assignments === true) ignored.add(key);
  }
  function decision(key: string) {
    // Only roster rows establish coverage. A stray override cannot speak for a semester.
    const semester = courseIdentity(key)?.semester;
    if (!semester || !semesters.has(semester)) return;
    if (ignored.has(key)) return true;
    if (!listed.has(key) || typeof overrides.get(key)?.ignore_assignments_updated_at === "string") return false;
    // An individual re-add starts fresh. If every row changed, a roster
    // replacement may have lost settings for courses the student still takes.
    if (survivingTerms.has(semester) && seen[key] !== undefined &&
        rowIds[key] !== undefined && seen[key] !== rowIds[key]) return false;
    return "resend";
  }
  return { courses: snapshot.courses, overrides, ignores: complete ? { ignored, decision, rowIds } : undefined };
}

function applyCourseIgnore(
  course: CourseOverride, decision: boolean | "resend" | undefined,
  answer?: { keepLocal: boolean; answeredAt: string },
) {
  // Use Server replaces old local ignores across every semester. Only effective
  // server ignores survive the replacement.
  if (answer?.keepLocal === false) decision = decision === true;
  if (decision === undefined) return;
  if (decision === "resend") {
    if (course.ignoreAssignments) course.ignoreAssignmentsPendingAt ??= new Date().toISOString();
    return;
  }
  if (course.ignoreAssignmentsPendingAt && (!answer || course.ignoreAssignmentsPendingAt > answer.answeredAt)) return;
  if (answer?.keepLocal && !!course.ignoreAssignments !== decision) {
    course.ignoreAssignments ??= false;
    course.ignoreAssignmentsPendingAt = answer.answeredAt;
    return;
  }
  course.ignoreAssignments = decision;
  delete course.ignoreAssignmentsPendingAt;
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
    const instructor = Array.isArray(row.instructors)
      ? row.instructors.filter((name): name is string => typeof name === "string" && !!name.trim()).join(", ") : "";
    const enrollment = typeof row.credits === "number" && Number.isFinite(row.credits)
      ? { dimension: "", allYear: "", requireOption: "", credits: row.credits } : undefined;
    roster.courses.push({ courseNo, schoolName, meetings, instructor: instructor || undefined, enrollment });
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

interface OverrideField {
  category: "sync_course_names" | "sync_course_colors";
  get(course: CourseOverride | undefined): CourseOverrideField | undefined;
  set(course: CourseOverride, value: CourseOverrideField): void;
  decode(row: Record<string, unknown>): [unknown, unknown];
  validate(value: string): boolean;
  payload(value: string): object;
}

function localizedName(locale: CourseLanguage): OverrideField {
  return {
    category: "sync_course_names",
    get: (course) => course?.names[locale],
    set: (course, value) => { course.names[locale] = value; },
    decode: ({ custom_names: names, custom_names_hlc: clocks }) => [
      isRecord(names) ? names[locale] : undefined,
      isRecord(clocks) ? clocks[locale] : undefined,
    ],
    validate: isCourseDisplayName,
    payload: (value) => ({ custom_name: value, locale }),
  };
}

const fields: OverrideField[] = [
  localizedName("en"),
  localizedName("zh"),
  {
    category: "sync_course_colors",
    get: (course) => course?.color,
    set: (course, value) => { course.color = value; },
    decode: (row) => [typeof row.color_hex === "string" ? row.color_hex.toLowerCase() : row.color_hex, row.color_hex_hlc],
    validate: isCourseColor,
    payload: (value) => ({ color_hex: value }),
  },
];

function readServerField(row: Record<string, unknown>, field: OverrideField, fallback: string): CourseOverrideField | undefined {
  const [raw, clock] = field.decode(row);
  const editedAt = isRevision(clock) && clock <= 8_640_000_000_000_000
    ? new Date(Math.floor(clock / 1000)).toISOString() : fallback;
  if (raw === "" || raw === null) return { value: null, editedAt, synced: true };
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return field.validate(value) ? { value, editedAt, synced: true } : undefined;
}

function findConflicts(
  local: CourseOverrides, pulled: CourseOverrides, checked: TigerSyncCategory[],
  timetable: CachedTimetable | undefined, terms: Record<string, RemoteTerm>,
): TigerSyncConflict {
  const categories = new Set<TigerSyncCategory>();
  for (const key of new Set([...Object.keys(local), ...Object.keys(pulled)])) {
    for (const field of fields) {
      const category = field.category;
      const localValue = field.get(local[key])?.value ?? null;
      const remoteValue = field.get(pulled[key])?.value ?? null;
      if (checked.includes(category) && localValue !== remoteValue) categories.add(category);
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
  private pending?: { session: SchoolSession; conflict: TigerSyncConflict; hasCourseIgnores: boolean };
  private answer?: { session: SchoolSession; keepLocal: boolean; categories: TigerSyncCategory[] };

  constructor(
    private readonly client: TigerSyncClient,
    private readonly timetable: SchoolTimetable,
    private readonly overrides: LocalCourseOverrides,
    private readonly manual: ManualCourses,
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

  /** The course categories TigerSync has synced at least once for this student. */
  async syncedOnce(session: SchoolSession, isCurrent: () => boolean): Promise<TigerSyncCategory[]> {
    const saved = (await this.progress.read())?.data;
    if (!isCurrent()) throw new Error("School session changed");
    return saved?.owner === accountCacheKey(session.studentId) ? saved.synced ?? [] : [];
  }

  async shareTerms(session: SchoolSession, isCurrent: () => boolean) {
    const saved = await this.progress.read();
    if (!isCurrent()) return [];
    const rosters = await this.timetable.historicalRosters(session);
    if (!isCurrent()) return [];
    const terms = new Map(Object.entries(rosters).map(([semester, numbers]) => [semester, new Set(numbers)]));
    if (saved?.data.owner === accountCacheKey(session.studentId)) {
      for (const [semester, remote] of Object.entries(saved.data.terms)) {
        const numbers = terms.get(semester) ?? new Set<string>();
        for (const course of remote.courses) numbers.add(course.courseNo);
        for (const number of [...remote.hidden, ...Object.keys(remote.dropped)]) numbers.delete(number);
        terms.set(semester, numbers);
      }
    }
    const current = await this.readTimetable(session, isCurrent);
    if (!isCurrent()) return [];
    if (current) terms.set(current.data.semester, new Set(current.data.courses.map(course => course.courseNo)));
    const visible = await this.manual.shareTerms(session, terms);
    return isCurrent() ? visible : [];
  }

  async readTimetable(session: SchoolSession, isCurrent: () => boolean): Promise<CachedTimetable | undefined> {
    if (!isCurrent()) return undefined;
    const school = await this.timetable.readCached();
    if (!isCurrent()) return undefined;
    const saved = await this.progress.read();
    if (!isCurrent()) return undefined;
    if (saved?.data.owner !== accountCacheKey(session.studentId)) return school;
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

  /** Prepare the course half of the assignment decision without changing it before the answer. */
  async checkAssignmentIgnores(snapshot: Record<string, unknown>, account: SyncAccount) {
    const saved = (await this.progress.read())?.data;
    checkSyncAccount(account);
    const seen = saved?.owner === accountCacheKey(account.studentId) ? saved.courseRowIds : undefined;
    const { ignores } = courseSnapshot(snapshot, seen);
    if (!ignores) return;
    const { ignored, decision } = ignores;
    const local = await this.overrides.read();
    const keys = (courses: CourseOverrides) =>
      new Set([...Object.keys(courses).filter(key => courses[key].ignoreAssignments !== undefined), ...ignored]);
    return {
      differ: [...keys(local)].some(key => {
        const value = decision(key);
        return typeof value === "boolean" && !!local[key]?.ignoreAssignments !== value;
      }),
      apply: (session: SchoolSession, answer?: { keepLocal: boolean; answeredAt: string }) =>
        this.overrides.update(session, account.isCurrent, courses => {
          for (const key of keys(courses)) {
            const value = decision(key);
            if (value !== undefined || (answer?.keepLocal === false && courses[key]?.ignoreAssignments !== undefined)) {
              applyCourseIgnore(courses[key] ??= { names: {} }, value, answer);
            }
          }
        }),
    };
  }

  async sync(
    { session, account, reenabled, finishChecks, applyReport }: SyncPass,
    preferences: TigerSyncPreferences, changed: () => void,
  ) {
    checkSyncAccount(account);
    const categories = (["sync_courses", "sync_course_names", "sync_course_colors"] as const)
      .filter((category) => syncEnabled(preferences, category));
    const roster = categories.includes("sync_courses");
    if (!roster) applyReport.rosterUpload = "settled";
    if (!categories.length) return;
    const pending = this.conflict(session);
    if (pending) {
      const available = { ...preferences };
      if (!this.pending?.hasCourseIgnores) available.sync_assignments = false;
      // The comparison has not committed yet, even for fields that matched.
      for (const category of reenabled) available[category] = false;
      await this.sendEdits(session, account, available, changed);
      return;
    }
    const { isCurrent } = account;
    const owner = accountCacheKey(session.studentId);
    const cached = await this.progress.read();
    const saved = cached?.data;
    checkSyncAccount(account);
    const previous = saved?.owner === owner ? saved : undefined;
    const checked = categories.filter((category) => reenabled.includes(category));
    const syncIgnores = syncEnabled(preferences, "sync_assignments");
    const since = previous && (!syncIgnores || previous.courseIgnoresRead) && (!roster || previous.manualDeletesReconciled)
      ? previous.revision : undefined;
    const { revision, snapshot } = await this.client.pullForConflict(account, since,
      (change) => change.entity_type === "course" || change.entity_type === "course_override", checked.length > 0);
    checkSyncAccount(account);
    let serverRosterFor = previous?.serverRosterFor;
    let hasCourseIgnores = previous?.courseIgnoresRead;

    if (snapshot) {
      if (snapshot.course_tombstones !== undefined && !Array.isArray(snapshot.course_tombstones)) {
        throw new Error("Invalid TigerSync course snapshot");
      }
      const { courses, overrides, ignores } = courseSnapshot(snapshot, previous?.courseRowIds);
      // Retry incomplete reads even at an unchanged revision. Other fields on
      // legacy backends can still sync without sending a course ignore.
      hasCourseIgnores = syncIgnores && ignores ? true : undefined;
      const terms = parseRoster(courses, snapshot.course_tombstones ?? []);
      const pulled: CourseOverrides = {};
      const receivedAt = new Date().toISOString();
      for (const [key, row] of overrides) {
        const course: CourseOverride = { names: {} };
        for (const field of fields) {
          const value = readServerField(row, field, receivedAt);
          if (value) field.set(course, value);
        }
        pulled[key] = course;
      }
      const answer = this.answer?.session === session ? this.answer : undefined;
      // A legacy switch may have been off since installation. Even without a
      // previous successful field sync, a local override can differ from the cloud.
      const priorChecks = checked.filter((category) => category !== "sync_courses" || previous?.synced?.includes(category));
      if (priorChecks.length && !answer) {
        const local = await this.overrides.read();
        checkSyncAccount(account);
        const localTimetable = await this.readTimetable(session, isCurrent);
        checkSyncAccount(account);
        const conflict = findConflicts(local, pulled, priorChecks, localTimetable, terms);
        if (conflict.categories.length) {
          this.pending = { session, conflict, hasCourseIgnores: !!ignores };
          changed();
          return;
        }
      }
      let resetRoster: CachedTimetable | undefined;
      if (answer?.categories.includes("sync_courses")) {
        const school = await this.timetable.readCached();
        checkSyncAccount(account);
        if (school?.data.courses.length && answer.keepLocal) {
          await this.keepLocalRoster(account, school);
          checkSyncAccount(account);
          resetRoster = school;
          this.upload = { session, digest: JSON.stringify(rosterUpload(school)) };
          terms[school.data.semester] = { courses: school.data.courses, dropped: {}, hidden: [] };
        }
        serverRosterFor = !answer.keepLocal && school ? rosterMembership(school) : undefined;
      }
      await this.overrides.update(session, isCurrent, (courses) => {
        for (const key of new Set([...Object.keys(courses), ...Object.keys(pulled)])) {
          const course = courses[key] ??= { names: {} };
          if (ignores && syncIgnores) applyCourseIgnore(course, ignores.decision(key));
          for (const field of fields) {
            if (!syncEnabled(preferences, field.category)) continue;
            const local = field.get(course);
            const value = field.get(pulled[key]);
            const needsResend = resetRoster?.data.courses.some(({ courseNo }) =>
              key === courseOverrideKey(resetRoster.data.semester, courseNo)) && field.category === "sync_course_names";
            if (needsResend && local?.value) {
              field.set(course, { value: local.value, editedAt: receivedAt });
            } else if (answer?.categories.includes(field.category)) {
              if (answer.keepLocal && (local?.value ?? null) !== (value?.value ?? null)) {
                field.set(course, { value: local?.value ?? null, editedAt: receivedAt });
              } else {
                field.set(course, value ?? { value: null, editedAt: receivedAt, synced: true });
              }
            } else if (local && checked.includes(field.category) && local.value === (value?.value ?? null)) {
              // The full comparison already acknowledged this previously local-only edit.
              field.set(course, value ?? { ...local, synced: true });
            } else if (value && (!local || local.synced)) {
              field.set(course, value);
            } else if (!value && local?.synced) {
              field.set(course, { value: null, editedAt: receivedAt, synced: true });
            }
          }
          // Once the server owns both locale fields, use the same selection as a fresh
          // device. Keep the backing locale while an edit is pending or both are clear.
          if (course.nameLocale && categories.includes("sync_course_names") &&
              Object.values(course.names).every((name) => name.synced) &&
              (course.names.en?.value || course.names.zh?.value)) {
            delete course.nameLocale;
          }
        }
      });
      checkSyncAccount(account);
      if (roster) {
        const tombstones = new Map((snapshot.course_tombstones ?? []).filter(isRecord)
          .map((row: Record<string, unknown>) => [rowKey(row), row.kind] as const));
        await this.manual.reconcileRoster(session, isCurrent,
          (term, number) => terms[term]?.courses.some(course => course.courseNo === number) ?? false,
          (term, number) => tombstones.has(courseOverrideKey(term, number)) ||
            (previous?.terms[term]?.courses.some(course => course.courseNo === number) ?? false),
          (term, number) => tombstones.get(courseOverrideKey(term, number)));
        checkSyncAccount(account);
      }
      const synced = [...new Set([...previous?.synced ?? [], ...categories])];
      await this.progress.write({
        owner, revision: answer?.keepLocal ? undefined : revision, courseIgnoresRead: hasCourseIgnores,
        courseRowIds: hasCourseIgnores ? ignores?.rowIds : previous?.courseRowIds,
        manualDeletesReconciled: roster || undefined,
        terms: roster ? terms : previous?.terms ?? {}, synced, serverRosterFor,
      });
      checkSyncAccount(account);
      if (checked.length) await finishChecks(checked);
      checkSyncAccount(account);
      noteSyncApplied(account);
      if (this.answer === answer) this.answer = undefined;
      if (isCurrent()) changed();
    } else if (previous && revision !== previous.revision) {
      checkSyncAccount(account);
      await this.progress.write({ ...previous, revision });
      checkSyncAccount(account);
      noteSyncApplied(account);
    }

    const school = this.schoolRead?.session === session ? this.schoolRead.snapshot : undefined;
    if (roster && school && rosterMembership(school) !== serverRosterFor) {
      const upload = rosterUpload(school);
      const digest = JSON.stringify(upload);
      const requested = Array.isArray(snapshot?.roster_requests) && snapshot.roster_requests.includes(school.data.semester);
      if (requested || this.upload?.session !== session || this.upload.digest !== digest) {
        try {
          await this.client.request(account, "/sync/courses/upload", { method: "POST", body: () => upload });
        } catch (error) {
          if (isCurrent() && error instanceof TigerSyncTransportError) {
            applyReport.rosterUpload = "pending";
            // A server-requested upload must be retried even if the roster still has the same digest.
            this.upload = undefined;
          }
          throw error;
        }
        checkSyncAccount(account);
        this.upload = { session, digest };
      }
    }
    if (roster && school) applyReport.rosterUpload = "settled";
    if (roster) {
      for (const { semester, number, at, kind } of await this.manual.pendingDeletes(session)) {
        const key = encodeURIComponent(courseOverrideKey(semester, number));
        const suffix = kind ? `&kind=${kind}` : "";
        await this.client.request(account, () => `/sync/courses/${key}?age_ms=${editAge(at)}${suffix}`, { method: "DELETE" });
        checkSyncAccount(account);
        await this.manual.finishDelete(session, semester, number, at);
      }
      for (const { semester, course, addedAt } of await this.manual.pending(session)) {
        const key = courseOverrideKey(semester, course.courseNo);
        const row = { ...courseUpload(semester, course), instructors: course.instructor ? [course.instructor] : [],
          credits: course.enrollment?.credits };
        const reply = await this.client.request(account, "/sync/courses/upload", {
          method: "POST", body: () => ({ courses: [row], adds: [{ course_key: key, age_ms: editAge(addedAt) }] }),
        });
        checkSyncAccount(account);
        const answer = Array.isArray(reply.adds) && reply.adds.find(add => isRecord(add) && add.course_key === key);
        if (typeof answer?.applied !== "boolean") throw new Error("Invalid TigerSync course add response");
        await this.manual.finishAdd(session, semester, course.courseNo, addedAt, account.isCurrent, answer.applied);
      }
    }
    await this.sendEdits(session, account, hasCourseIgnores ? preferences : { ...preferences, sync_assignments: false }, changed);
  }

  private async keepLocalRoster(account: SyncAccount, local: CachedTimetable) {
    const query = new URLSearchParams({ semester: local.data.semester, age_ms: "0" });
    await this.client.request(account, `/sync/courses?${query}`, { method: "DELETE" });
    checkSyncAccount(account);
    await this.client.request(account, "/sync/courses/upload", { method: "POST", body: () => rosterUpload(local) });
  }

  private async patchOverride(account: SyncAccount, key: string, payload: object, editedAt: string) {
    try {
      const reply = await this.client.request(account, `/sync/courses/${encodeURIComponent(key)}/override`, {
        method: "PATCH", body: () => ({ ...payload, age_ms: editAge(editedAt) }),
      });
      checkSyncAccount(account);
      if (!Array.isArray(reply.applied)) throw new Error("Invalid TigerSync override response");
      return reply;
    } catch (error) {
      if (!(error instanceof TigerSyncError && error.status === 404 && error.code === "course_not_found")) throw error;
      // Retry after the missing base row has been uploaded.
      checkSyncAccount(account);
      this.upload = undefined;
      return undefined;
    }
  }

  private async sendEdits(
    session: SchoolSession, account: SyncAccount, preferences: TigerSyncPreferences, changed: () => void,
  ) {
    checkSyncAccount(account);
    const courses = await this.overrides.read();
    checkSyncAccount(account);
    for (const [key, course] of Object.entries(courses)) {
      if (course.ignoreAssignmentsPendingAt && syncEnabled(preferences, "sync_assignments")) {
        const reply = await this.patchOverride(account, key,
          { ignore_assignments: course.ignoreAssignments }, course.ignoreAssignmentsPendingAt);
        if (reply) {
          const winner = reply.ignore_assignments;
          if (typeof winner !== "boolean") throw new Error("Invalid TigerSync course ignore response");
          await this.overrides.update(session, account.isCurrent, (latest) => {
            const current = latest[key];
            if (current && current.ignoreAssignmentsPendingAt === course.ignoreAssignmentsPendingAt &&
                current.ignoreAssignments === course.ignoreAssignments) {
              current.ignoreAssignments = winner;
              delete current.ignoreAssignmentsPendingAt;
            }
          });
          checkSyncAccount(account);
          changed();
        }
      }
      for (const field of fields) {
        const edit = field.get(course);
        if (!edit || edit.synced || !syncEnabled(preferences, field.category)) continue;
        const reply = await this.patchOverride(account, key, field.payload(edit.value ?? ""), edit.editedAt);
        if (!reply) continue;
        const winner = readServerField(reply, field, edit.editedAt) ??
          { value: null, editedAt: edit.editedAt, synced: true };
        await this.overrides.update(session, account.isCurrent, (latest) => {
          const current = field.get(latest[key]);
          if (current?.editedAt === edit.editedAt && current.value === edit.value && !current.synced) {
            field.set(latest[key], winner);
          }
        });
        checkSyncAccount(account);
        changed();
      }
    }
  }
}
