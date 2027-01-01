import { randomUUID } from "node:crypto";
import type { ImportedTimetable, PenPalAllows, PenPalPausedBy, PenPalState } from "../../shared/timetable";
import { penPalMayReadClassTable } from "../../shared/timetable";
import { decodeTimetableShare } from "../../shared/timetable-share";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin, SchoolSession } from "../school/school-login";
import type { SyncAccount, TigerSyncClient, TigerSyncError } from "../tigersync/client";
import { appliedToPeople, type PenPalPreferencesStore } from "../tigersync/pen-pals-document";
import { CourseQuery, courseNumberPattern, isRecord, isSemester } from "./course-selection";
import { isCourse } from "./timetable-cache";

interface SavedImports {
  owner: string;
  people: ImportedTimetable[];
  /** An interrupted DELETE has no known outcome. Keep its table until the next full list. */
  awaitingList?: ImportedTimetable[];
  /** The ETag of the pen pal list the pen pals were last read from, kept with them (Mac `penPalsETag`). */
  penPalsETag?: string;
}

interface PendingRemovals {
  owner: string;
  /** Confirmed removals still waiting for imported.json to be replaced. */
  pairingIds: string[];
  /** Recorded before DELETE. A restart cannot infer the server's answer from these. */
  attempts?: string[];
}

interface RemovalState {
  confirmed: Set<string>;
  interrupted: Set<string>;
  sending: Set<string>;
  needsSave?: boolean;
  retrySave?: Promise<boolean>;
}

export function isPendingRemovals(value: unknown): value is PendingRemovals {
  const ids = (value: unknown) => Array.isArray(value) && value.every(id => typeof id === "string" && !!id);
  return isRecord(value) && typeof value.owner === "string" && ids(value.pairingIds) &&
    (value.attempts === undefined || ids(value.attempts));
}

function isAllows(value: unknown): value is PenPalAllows {
  return isRecord(value) && typeof value.liveClassTable === "boolean" &&
    typeof value.clubs === "boolean" && typeof value.assignments === "boolean";
}

function isPenPalState(value: unknown): value is PenPalState {
  return isRecord(value) && typeof value.pairingId === "string" && !!value.pairingId &&
    (value.name === undefined || typeof value.name === "string") &&
    typeof value.pairedAt === "string" && !!value.pairedAt &&
    isAllows(value.allowsMe) && isAllows(value.iAllow) &&
    (value.paused === undefined || typeof value.paused === "boolean") &&
    (value.pausedBy === undefined || value.pausedBy === "me" || value.pausedBy === "them" || value.pausedBy === "both") &&
    (value.listedClassTableVersion === undefined || typeof value.listedClassTableVersion === "string") &&
    (value.appliedClassTableVersion === undefined || typeof value.appliedClassTableVersion === "string") &&
    (value.lastReadAt === undefined || typeof value.lastReadAt === "string") &&
    isRecord(value.colors) && Object.values(value.colors).every(semester =>
      isRecord(semester) && Object.values(semester).every(color =>
        color === null || (typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color))));
}

export function isSavedImports(value: unknown): value is SavedImports {
  return isRecord(value) && typeof value.owner === "string" && Array.isArray(value.people) &&
    (value.penPalsETag === undefined || typeof value.penPalsETag === "string") &&
    (value.awaitingList === undefined || (Array.isArray(value.awaitingList) &&
      value.awaitingList.every(person => isPerson(person) && person.penPal))) &&
    value.people.every(isPerson);
}

function isPerson(person: unknown): person is ImportedTimetable {
  return isRecord(person) && typeof person.id === "string" &&
    typeof person.nickname === "string" && typeof person.studentId === "string" &&
    Array.isArray(person.terms) && (person.terms.length > 0 || person.penPal !== undefined) && person.terms.every(term =>
      isRecord(term) && typeof term.semester === "string" && Array.isArray(term.courses) && term.courses.every(isCourse) &&
      (term.courseNos === undefined || (Array.isArray(term.courseNos) &&
        term.courseNos.every(number => typeof number === "string" && courseNumberPattern.test(number))))) &&
    (person.placement === undefined || person.placement === "rotation" ||
      person.placement === "longPressMenu" || person.placement === "other") &&
    (person.penPal === undefined || isPenPalState(person.penPal));
}

export class ImportedTimetables {
  private readonly query: CourseQuery;
  private readonly pending = new WeakMap<SchoolSession, RemovalState>();

  constructor(private readonly school: SchoolLogin, schoolOrigin: string | undefined,
    private readonly cache: LocalCache<SavedImports>,
    private readonly removals: LocalCache<PendingRemovals>,
    /** Whether pen pals may be shown at all: TigerSync with course sync on this device. */
    private readonly penPalsVisible: () => boolean | Promise<boolean> = () => true) {
    this.query = new CourseQuery(schoolOrigin);
  }

  async read() {
    const session = this.school.getSession();
    if (!session) return [];
    const saved = await this.readAll();
    if (this.school.getSession() !== session || !saved) return [];
    // Like Mac's `drawn`, a device with its own sync off draws none of its pen pals, while
    // share-code copies stay. The entries remain cached for when sync returns.
    const visible = !saved.people.some(person => person.penPal) || await this.penPalsVisible();
    if (this.school.getSession() !== session) return [];
    return visible ? saved.people : saved.people.filter(person => !person.penPal);
  }

  private async pendingFor(session: SchoolSession) {
    if (this.school.getSession() !== session) return undefined;
    const known = this.pending.get(session);
    if (known) return known;
    const recorded = await this.removals.read();
    if (this.school.getSession() !== session) return undefined;
    // Concurrent first reads share edits made since the read began.
    const saved = recorded?.data.owner === accountCacheKey(session.studentId) ? recorded.data : undefined;
    const pending = this.pending.get(session) ?? {
      confirmed: new Set(saved?.pairingIds), interrupted: new Set(saved?.attempts), sending: new Set<string>(),
    };
    this.pending.set(session, pending);
    return pending;
  }

  /** Every saved entry for the current account, pen pals included regardless of sync visibility. */
  async readAll() {
    const session = this.school.getSession();
    if (!session) return undefined;
    const owner = accountCacheKey(session.studentId);
    const pending = await this.pendingFor(session);
    if (this.school.getSession() !== session || !pending) return undefined;
    // The saved timetable may already reflect the removal or the full list even
    // when updating the pending record failed. Retry from the current session state.
    if (pending.needsSave) {
      pending.retrySave ??= this.savePending(session, pending).finally(() => {
        pending.retrySave = undefined;
      });
      await pending.retrySave;
      if (this.school.getSession() !== session) return undefined;
    }
    const saved = await this.cache.read();
    if (this.school.getSession() !== session || saved?.data.owner !== owner) return undefined;
    if (!pending.confirmed.size && !pending.interrupted.size) return saved.data;

    // Keep an interrupted pairing out of view offline, but retain its original table
    // for reconciliation. Move it and invalidate the ETag in one queued replacement.
    const removalIds = () => new Set([...pending.confirmed, ...pending.interrupted]);
    let ids = removalIds();
    const keep = (p: ImportedTimetable) => !p.penPal || !ids.has(p.penPal.pairingId);
    let people = saved.data.people.filter(keep);
    const current = () => this.school.getSession() === session;
    try {
      await this.cache.update(previous => {
        if (previous?.owner !== owner) throw new Error("Imported timetables changed");
        // A full list ahead of this edit in the queue may already have settled the attempt.
        ids = removalIds();
        people = previous.people.filter(keep);
        if (!ids.size) return undefined;
        const held = previous.people.filter(p => p.penPal && pending.interrupted.has(p.penPal.pairingId));
        return { owner, people, awaitingList: held.length ? [...(previous.awaitingList ?? []), ...held] : previous.awaitingList };
      }, undefined, current);
    } catch {
      return current() ? { owner, people } : undefined;
    }
    if (!current()) return undefined;
    for (const id of ids) {
      pending.confirmed.delete(id);
      pending.interrupted.delete(id);
    }
    await this.savePending(session, pending);
    return current() ? { owner, people } : undefined;
  }

  private async savePending(session: SchoolSession, pending: RemovalState) {
    const current = () => this.school.getSession() === session;
    if (!current()) return false;
    try {
      const attempts = [...pending.interrupted, ...pending.sending];
      if (pending.confirmed.size || attempts.length) {
        await this.removals.write({
          owner: accountCacheKey(session.studentId), pairingIds: [...pending.confirmed], attempts,
        }, current);
      } else {
        await this.removals.clear();
      }
      if (!current()) return false;
      pending.needsSave = false;
      return true;
    } catch {
      if (!current()) return false;
      pending.needsSave = true;
      console.warn("Could not save pending pen pal removals");
      return false;
    }
  }

  async removePenPal(session: SchoolSession, pairingId: string, send: () => Promise<void>) {
    const current = () => this.school.getSession() === session;
    const pending = await this.pendingFor(session);
    if (!current() || !pending) throw new Error("School session changed");
    // Keep the table visible during the request, but make a crash recoverable before sending it.
    pending.sending.add(pairingId);
    try {
      const recorded = await this.savePending(session, pending);
      if (!current() || !recorded) throw new Error("Cannot record pen pal removal");
      await send();
      if (!current()) throw new Error("School session changed");
      pending.confirmed.add(pairingId);
      pending.sending.delete(pairingId);
      // Only retry the local edit. A locked profile still has the pre-request record.
      for (let attempt = 0; attempt < 2 && current(); attempt++) {
        const applied = await this.replace(session, people =>
          people.filter(person => person.penPal?.pairingId !== pairingId), null).catch(() => false);
        if (!current()) throw new Error("School session changed");
        if (applied) {
          pending.confirmed.delete(pairingId);
          break;
        }
      }
    } finally {
      if (current()) {
        pending.sending.delete(pairingId);
        await this.savePending(session, pending);
      }
    }
  }

  /**
   * A fresh list resolves interrupted removals and supplies its own ETag. A local
   * removal passes null to invalidate it. Other edits leave the ETag alone.
   * The edit runs against the latest saved value inside the cache queue and is refused when the
   * session moved on, so a late answer cannot write into another account.
   */
  async replace(session: SchoolSession, edit: (people: ImportedTimetable[]) => ImportedTimetable[] | undefined,
    list?: { etag?: string; current: () => boolean } | null) {
    const current = list?.current ?? (() => this.school.getSession() === session);
    if (!current()) return false;
    const owner = accountCacheKey(session.studentId);
    let applied = false;
    await this.cache.update(previous => {
      if (!current()) return undefined;
      if (previous && previous.owner !== owner) return undefined;
      const people = previous?.people ?? [];
      // Only a fresh server list can settle a request interrupted before its result was saved.
      if (list && previous?.awaitingList) {
        for (const held of previous.awaitingList) {
          if (!people.some(person => person.studentId === held.studentId)) people.push(held);
        }
      }
      const edited = edit(people);
      if (!edited) return undefined;
      applied = true;
      return {
        owner,
        people: edited,
        awaitingList: list ? undefined : previous?.awaitingList,
        penPalsETag: list === undefined ? previous?.penPalsETag : list?.etag,
      };
    }, undefined, current);
    if (!applied || !current()) return false;
    // If quarantine failed, the original tables were still in people. The saved list
    // resolves those startup attempts too. Leave newer requests and confirmations alone.
    const pending = list && this.pending.get(session);
    if (pending?.interrupted.size) {
      pending.interrupted.clear();
      await this.savePending(session, pending);
    }
    return current();
  }

  async delete(id: string) {
    const session = this.school.getSession();
    if (!session) throw new Error("Sign in to delete a classmate");
    const owner = accountCacheKey(session.studentId);
    await this.cache.update(previous => {
      if (this.school.getSession() !== session || previous?.owner !== owner)
        throw new Error("School session changed");
      // A pen pal pairing ends on the backend, never by local deletion.
      if (previous.people.some(person => person.id === id && person.penPal))
        throw new Error("Pen pal cannot be deleted locally");
      return { ...previous, people: previous.people.filter(person => person.id !== id) };
    });
    if (this.school.getSession() !== session) throw new Error("School session changed");
  }

  async rename(id: string, nickname: string) {
    const session = this.school.getSession();
    if (!session) throw new Error("Sign in to rename a classmate");
    const owner = accountCacheKey(session.studentId);
    await this.cache.update(previous => {
      if (this.school.getSession() !== session || previous?.owner !== owner ||
          !previous.people.some(person => person.id === id)) throw new Error("Unknown imported classmate");
      // A pen pal rename also records the synced document, in the IPC handler above this.
      return {
        ...previous,
        people: previous.people.map(person => person.id === id ? { ...person, nickname } : person),
      };
    });
    if (this.school.getSession() !== session) throw new Error("School session changed");
    return nickname;
  }

  async save(code: string, nickname: string, language: "en" | "zh", replaceId?: string) {
    const session = this.school.getSession();
    const shared = decodeTimetableShare(code);
    if (!session || shared.studentId === session.studentId.toUpperCase()) throw new Error("Invalid import");
    const checkSession = () => {
      if (this.school.getSession() !== session) throw new Error("School session changed");
    };
    const owner = accountCacheKey(session.studentId);
    const person: ImportedTimetable = { id: randomUUID(), studentId: shared.studentId, nickname, terms: [] };
    for (const { semester, courseNos } of shared.terms) {
      const rows = await Promise.all(courseNos.map(no => this.query.findCourse(semester, no, language)));
      checkSession();
      person.terms.push({ semester, courses: rows.filter(course => course !== undefined) });
    }
    let savedPerson = person;
    await this.cache.update(previous => {
      checkSession();
      const saved = previous?.owner === owner ? previous : { owner, people: [] };
      const people = saved.people;
      const existing = person.studentId ? people.find(entry => entry.studentId === person.studentId) : undefined;
      // Pairing with the same student replaces the copy (Mac `add`): the live entry wins as-is.
      if (existing?.penPal) {
        savedPerson = existing;
        return previous;
      }
      if (existing?.id !== replaceId) throw new Error("Imported timetable changed");
      if (!existing) return { ...saved, people: [...people, person] };
      person.id = existing.id;
      person.nickname = existing.nickname;
      savedPerson = person;
      return {
        ...saved,
        people: people.map(entry => entry.id === existing.id ? person : entry),
      };
    });
    checkSession();
    return savedPerson;
  }
}

interface ListedPenPal {
  pairingId: string;
  studentId: string;
  name?: string;
  pairedAt: string;
  allowsMe: PenPalAllows;
  iAllow: PenPalAllows;
  paused: boolean;
  pausedBy?: PenPalPausedBy;
  listedClassTableVersion?: string;
}

function isListedAllows(value: unknown): value is PenPalAllows {
  return isRecord(value) && typeof value.live_class_table === "boolean" &&
    typeof value.clubs === "boolean" && typeof value.assignments === "boolean";
}

function parseListedPenPal(value: unknown): ListedPenPal | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id ||
      typeof value.student_id !== "string" || !value.student_id ||
      typeof value.paired_at !== "string" || Number.isNaN(Date.parse(value.paired_at)) ||
      !isListedAllows(value.allows_me) || !isListedAllows(value.i_allow)) return undefined;
  if (value.name !== undefined && value.name !== null && typeof value.name !== "string") return undefined;
  if (value.paused !== undefined && typeof value.paused !== "boolean") return undefined;
  if (value.paused_by !== undefined && value.paused_by !== null &&
      value.paused_by !== "me" && value.paused_by !== "them" && value.paused_by !== "both") return undefined;
  const versions = value.versions === undefined || value.versions === null ? undefined : value.versions;
  if (versions !== undefined && (!isRecord(versions) || typeof versions.class_table !== "string")) return undefined;
  const allows = (wire: PenPalAllows & Record<string, unknown>): PenPalAllows => ({
    liveClassTable: wire.live_class_table === true,
    clubs: wire.clubs === true,
    assignments: wire.assignments === true,
  });
  return {
    pairingId: value.id.toLowerCase(),
    studentId: value.student_id,
    name: typeof value.name === "string" && value.name ? value.name : undefined,
    pairedAt: value.paired_at,
    allowsMe: allows(value.allows_me as PenPalAllows & Record<string, unknown>),
    iAllow: allows(value.i_allow as PenPalAllows & Record<string, unknown>),
    paused: value.paused === true,
    pausedBy: value.paused_by === "me" || value.paused_by === "them" || value.paused_by === "both"
      ? value.paused_by : undefined,
    listedClassTableVersion: versions && typeof versions.class_table === "string"
      ? versions.class_table : undefined,
  };
}

interface ListedClassTable {
  version: string;
  terms: { semester: string; courses: { courseNo: string; color: string | null }[] }[];
}

function parseClassTable(value: Record<string, unknown>): ListedClassTable | undefined {
  if (typeof value.version !== "string" || !value.version || !Array.isArray(value.terms)) return undefined;
  const terms: ListedClassTable["terms"] = [];
  for (const term of value.terms) {
    if (!isRecord(term) || !isSemester(term.semester) || !Array.isArray(term.courses)) return undefined;
    const courses: ListedClassTable["terms"][number]["courses"] = [];
    for (const course of term.courses) {
      if (!isRecord(course) || typeof course.course_no !== "string" || !courseNumberPattern.test(course.course_no) ||
          (course.color !== null && course.color !== undefined &&
            (typeof course.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(course.color)))) return undefined;
      courses.push({
        courseNo: course.course_no,
        color: typeof course.color === "string" ? course.color : null,
      });
    }
    terms.push({ semester: term.semester, courses });
  }
  return { version: value.version, terms };
}

/**
 * Reads the pen pal list and each live shared class table into the imported-timetables cache
 * (#216), behind TigerSync with course sync. Mirrors Mac's `PenPalRefresh` for class tables
 * only: clubs and assignments reads and their versions stay for their own tickets. Ending
 * a pairing follows Mac's PenPalChanges (#252). Drawn numbers join the course-change query in
 * `courseChangeList` (#226); the alias document is #219.
 */
export class PenPalTimetables {
  private readonly query: CourseQuery;
  private readonly ending = new WeakSet<SchoolSession>();
  private listGeneration = 0;

  constructor(private readonly school: SchoolLogin, schoolOrigin: string | undefined,
    private readonly imports: ImportedTimetables,
    private readonly client: TigerSyncClient,
    private readonly language: () => "en" | "zh",
    /** Tells the renderer the drawn people changed (new IPC broadcast wired in `ipc.ts`). */
    private readonly changed: () => void,
    /** The synced `pen_pals` document (#219): replacements keep their import's place, then it applies. */
    private readonly preferences?: PenPalPreferencesStore) {
    this.query = new CourseQuery(schoolOrigin);
  }

  /**
   * Whether turning TigerSync or course sync off on this device pauses the student's pen pals
   * (#218; Mac `PenPalChanges.isLastSharingDevice`): the `last_sharing_device` of a fresh list
   * read, or `null` when the backend did not say or could not be read, in which case the
   * student is asked first.
   */
  async isLastSharingDevice(account: SyncAccount): Promise<boolean | null> {
    try {
      const answer = await this.client.get(account, "/pen-pals");
      const last = answer?.value.last_sharing_device;
      return typeof last === "boolean" ? last : null;
    } catch {
      return null;
    }
  }

  async end(id: string, account: SyncAccount) {
    const session = this.school.getSession();
    if (!session || session.studentId !== account.studentId || this.ending.has(session))
      throw new Error("Invalid pen pal removal");
    this.ending.add(session);
    try {
      // Resolve the local selection against this account's visible people. Only the
      // server's pairing ID can be used for DELETE, never a nickname or a share-code ID.
      const current = () => account.isCurrent() && this.school.getSession() === session;
      const people = await this.imports.read();
      if (!current()) throw new Error("School session changed");
      const pairingId = people.find(person => person.id === id)?.penPal?.pairingId;
      if (!pairingId) throw new Error("Unknown pen pal");
      await this.imports.removePenPal(session, pairingId, async () => {
        if (!current()) throw new Error("School session changed");
        await this.client.endPenPal(account, pairingId);
        if (!current()) throw new Error("School session changed");
        // Discard lists requested before confirmation, even during a local retry.
        this.listGeneration++;
      });
      if (!current()) throw new Error("School session changed");
      this.changed();
    } finally {
      this.ending.delete(session);
    }
  }

  async refresh(account: SyncAccount) {
    const session = this.school.getSession();
    if (!session || session.studentId !== account.studentId) return;
    const generation = this.listGeneration;
    const current = () => generation === this.listGeneration && account.isCurrent() && this.school.getSession() === session;
    try {
      if (!current()) return;
      const saved = await this.imports.readAll();
      if (!current()) return;
      const answer = await this.client.get(account, "/pen-pals", saved?.penPalsETag);
      if (!current()) return;
      if (answer) {
        if (!(await this.takeList(session, answer.value, answer.etag, current))) return;
      }
      // Read each changed live class table, then describe its missing numbers at the school.
      // One person's failed read keeps their last read table and never stops the others
      // (Mac isolates each person's read in `PenPalRefresh.read`); an account change aborts.
      for (const person of (await this.imports.readAll())?.people ?? []) {
        if (!person.penPal || !current()) continue;
        try {
          await this.readClassTable(account, session, person, current);
        } catch {
          if (!current()) return;
          console.warn("Pen pal refresh failed");
        }
      }
      for (const person of (await this.imports.readAll())?.people ?? []) {
        if (!person.penPal || !current()) continue;
        try {
          await this.lookUpMissing(account, session, person, current);
        } catch {
          if (!current()) return;
          console.warn("Pen pal refresh failed");
        }
      }
    } catch {
      // Like Mac, a failed pen pal read keeps the last read tables and says nothing to sync status.
      if (current()) console.warn("Pen pal refresh failed");
    }
  }

  private async takeList(session: SchoolSession, value: Record<string, unknown>, etag: string | undefined,
    current: () => boolean) {
    // Rewriting the drawn list and projecting the stored document onto it are one step
    // against a local rename (the store lock), like a synced adoption.
    if (this.preferences) return this.preferences.exclusive(() => this.takeListNow(session, value, etag, current));
    return this.takeListNow(session, value, etag, current);
  }

  private async takeListNow(session: SchoolSession, value: Record<string, unknown>, etag: string | undefined,
    current: () => boolean) {
    const wire = value.pen_pals;
    if (!Array.isArray(wire)) return false;
    const listed: ListedPenPal[] = [];
    for (const entry of wire) {
      const parsed = parseListedPenPal(entry);
      // Mac decodes the list as a whole: one undecodable row fails the read, so the existing
      // pen pals (and their last read tables) stay and the new ETag is not stored.
      if (!parsed) return false;
      listed.push(parsed);
    }
    const listedIds = new Set(listed.map(entry => entry.pairingId));
    const replacedKeys = new Set<string>();
    let changed = false;
    const applied = await this.imports.replace(session, people => {
      const next = people.filter(person => !person.penPal || listedIds.has(person.penPal.pairingId));
      // A removal alone is a change: Mac's store write always notifies, so the renderer
      // drops the removed pen pal without a reload even when nobody is left to list.
      if (next.length !== people.length) changed = true;
      for (const entry of listed) {
        const known = next.find(person => person.penPal?.pairingId === entry.pairingId);
        if (known?.penPal) {
          known.penPal = {
            ...known.penPal,
            name: entry.name,
            pairedAt: entry.pairedAt,
            allowsMe: entry.allowsMe,
            iAllow: entry.iAllow,
            paused: entry.paused,
            pausedBy: entry.pausedBy,
            listedClassTableVersion: entry.listedClassTableVersion,
          };
          changed = true;
          continue;
        }
        // Pairing with a student imported by share code replaces the copy, keeping its nickname.
        const imported = next.find(person => !person.penPal && person.studentId === entry.studentId);
        const state: PenPalState = {
          pairingId: entry.pairingId,
          name: entry.name,
          pairedAt: entry.pairedAt,
          allowsMe: entry.allowsMe,
          iAllow: entry.iAllow,
          paused: entry.paused,
          pausedBy: entry.pausedBy,
          listedClassTableVersion: entry.listedClassTableVersion,
          colors: {},
        };
        if (imported) {
          imported.penPal = state;
          replacedKeys.add(entry.pairingId);
        } else {
          next.push({
            id: randomUUID(),
            studentId: entry.studentId,
            nickname: entry.name ?? entry.studentId,
            terms: [],
            penPal: state,
          });
        }
        changed = true;
      }
      return next;
    }, { etag, current });
    if (applied && this.preferences && current()) {
      // Mac `take`: a replaced import keeps its nickname/section/order stamped at pairing,
      // then the stored document applies to the whole list. The store lock makes reading
      // the document and projecting it atomic against a local rename, like an adoption.
      const preferences = this.preferences;
      const proceeded = await preferences.exclusive(async () => {
        if (replacedKeys.size) {
          const people = (await this.imports.readAll())?.people ?? [];
          if (!current()) return false;
          await preferences.keepImports(session.studentId, current, people, replacedKeys);
        }
        if (current()) {
          const document = await preferences.localDocument(accountCacheKey(session.studentId));
          if (!current()) return false;
          let appliedDocument = false;
          const drew = await this.imports.replace(session, people => {
            const next = appliedToPeople(document, people);
            appliedDocument = JSON.stringify(next.map(person => [person.id, person.nickname, person.placement])) !==
              JSON.stringify(people.map(person => [person.id, person.nickname, person.placement]));
            return next;
          });
          if (drew && appliedDocument) changed = true;
        }
        return true;
      });
      if (!proceeded) return false;
    }
    if (applied && changed) this.changed();
    return current();
  }

  private async readClassTable(account: SyncAccount, session: SchoolSession, person: ImportedTimetable,
    current: () => boolean) {
    const state = person.penPal;
    if (!state || !penPalMayReadClassTable(state) ||
        state.listedClassTableVersion === state.appliedClassTableVersion) return;
    const listedVersion = state.listedClassTableVersion;
    let table: ListedClassTable | undefined;
    try {
      const answer = await this.client.get(account, `/pen-pals/${encodeURIComponent(state.pairingId)}/class-table`);
      if (!answer || !current()) return;
      table = parseClassTable(answer.value);
    } catch (error) {
      // A refusal (frozen, not allowed, paused, gone) keeps the last read table, as on Mac.
      if (error instanceof Error && "code" in error && typeof (error as TigerSyncError).code === "string") return;
      throw error;
    }
    if (!table || !current()) return;
    const applied = await this.imports.replace(session, people => {
      const entry = people.find(candidate => candidate.id === person.id);
      const held = entry?.penPal;
      // A late answer lands only while the same listing still allows this read.
      if (!entry || !held || !penPalMayReadClassTable(held) || held.listedClassTableVersion !== listedVersion) {
        return undefined;
      }
      entry.terms = table!.terms.map(term => ({
        semester: term.semester,
        courseNos: term.courses.map(course => course.courseNo),
        courses: (entry.terms.find(heldTerm => heldTerm.semester === term.semester)?.courses ?? [])
          .filter(course => term.courses.some(listed => listed.courseNo === course.courseNo)),
      }));
      const colors: PenPalState["colors"] = {};
      for (const term of table!.terms) {
        colors[term.semester] = Object.fromEntries(term.courses.map(course => [course.courseNo, course.color]));
      }
      entry.penPal = {
        ...held,
        colors,
        appliedClassTableVersion: table!.version,
        lastReadAt: new Date().toISOString(),
      };
      return people;
    });
    if (applied) this.changed();
  }

  private async lookUpMissing(account: SyncAccount, session: SchoolSession, person: ImportedTimetable,
    current: () => boolean) {
    for (const term of person.terms) {
      const numbers = term.courseNos;
      if (!numbers?.length || !current()) continue;
      const missing = numbers.filter(number => !term.courses.some(course => course.courseNo === number));
      if (!missing.length) continue;
      const found = (await Promise.all(missing.map(async number => {
        try {
          return await this.query.findCourse(term.semester, number, this.language());
        } catch {
          return undefined;
        }
      }))).filter(course => course !== undefined);
      if (!found.length || !current()) continue;
      const applied = await this.imports.replace(session, people => {
        const entry = people.find(candidate => candidate.id === person.id);
        const heldTerm = entry?.terms.find(candidate => candidate.semester === term.semester);
        // The numbers changed under the lookup: the next refresh describes the new list.
        if (!entry?.penPal || !heldTerm ||
            JSON.stringify(heldTerm.courseNos ?? []) !== JSON.stringify(numbers)) return undefined;
        const byNumber = new Map(heldTerm.courses.map(course => [course.courseNo, course]));
        for (const course of found) byNumber.set(course.courseNo, course);
        heldTerm.courses = numbers.flatMap(number => byNumber.get(number) ? [byNumber.get(number)!] : []);
        return people;
      });
      if (applied) this.changed();
    }
  }
}
