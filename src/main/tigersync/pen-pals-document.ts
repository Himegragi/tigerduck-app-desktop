import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { SchoolSession } from "../school/school-login";
import type { ImportedPlacement, ImportedTimetable } from "../../shared/timetable";
import { penPalDefaultNickname } from "../../shared/timetable";
import { checkSyncAccount, isRevision, TigerSyncError, type SyncAccount, type TigerSyncClient } from "./client";
import type { ImportedTimetables } from "../timetable/imported-timetables";
import { isRecord } from "../timetable/course-selection";

/**
 * The `pen_pals` settings document (#219, Mac `PenPalsDocument` over
 * `PenPalPreferences`): the viewer's nickname and list section for each pen pal, the pen
 * pals' order and the viewer's own nickname, each stamped with the time it was set. A
 * pairing ID is read in any letter case and written lower case; an entry for a pairing
 * this device does not know is kept as it came.
 */

export const penPalsDocumentNamespace = "pen_pals";
const firstSection: ImportedPlacement = "rotation";

interface Stamped<T> {
  value: T;
  /** The stamp text as written, sent back unchanged (Mac: `DocumentStamp.text`). */
  at: string;
  time: number;
}

interface PenPalEntry {
  nickname?: Stamped<string>;
  section?: Stamped<string>;
}

export interface PenPalsDocument {
  penPals: Record<string, PenPalEntry>;
  order?: Stamped<string[]>;
  ownNickname?: Stamped<string>;
}

const emptyDocument: PenPalsDocument = { penPals: {} };

function stampTime(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const time = Date.parse(text);
  return Number.isFinite(time) ? time : undefined;
}

function stampedString(value: unknown, at: unknown): Stamped<string> | undefined {
  if (typeof value !== "string") return undefined;
  const time = stampTime(at);
  return time === undefined ? undefined : { value, at: at as string, time };
}

function later<T>(local: Stamped<T> | undefined, server: Stamped<T> | undefined): Stamped<T> | undefined {
  if (!local) return server;
  if (!server) return local;
  // Mac: `StampedValue.later` — the later stamp wins, a tie keeps the server's.
  return local.time > server.time ? local : server;
}

/** Mac: `PenPalsDocument.init(json:)` — an entry without a value or its time reads as absent. */
export function parsePenPalsDocument(object: Record<string, unknown>): PenPalsDocument {
  const document: PenPalsDocument = { penPals: {} };
  if (isRecord(object.pen_pals)) {
    for (const [rawId, rawEntry] of Object.entries(object.pen_pals)) {
      if (!isRecord(rawEntry)) continue;
      const entry: PenPalEntry = {};
      const nickname = stampedString(rawEntry.nickname, rawEntry.nickname_at);
      if (nickname) entry.nickname = nickname;
      const section = stampedString(rawEntry.section, rawEntry.section_at);
      if (section) entry.section = section;
      if (!entry.nickname && !entry.section) continue;
      const id = rawId.toLowerCase();
      const held = document.penPals[id] ?? {};
      document.penPals[id] = {
        nickname: later(entry.nickname, held.nickname),
        section: later(entry.section, held.section),
      };
    }
  }
  if (isRecord(object.order) && Array.isArray(object.order.ids) &&
      object.order.ids.every(id => typeof id === "string")) {
    const time = stampTime(object.order.at);
    if (time !== undefined) {
      document.order = {
        value: (object.order.ids as string[]).map(id => id.toLowerCase()),
        at: object.order.at as string,
        time,
      };
    }
  }
  if (isRecord(object.own)) {
    const own = stampedString(object.own.nickname, object.own.nickname_at);
    if (own) document.ownNickname = own;
  }
  return document;
}

function toWire(document: PenPalsDocument): Record<string, unknown> {
  const penPals: Record<string, Record<string, string>> = {};
  for (const [id, entry] of Object.entries(document.penPals)) {
    const wire: Record<string, string> = {};
    if (entry.nickname) {
      wire.nickname = entry.nickname.value;
      wire.nickname_at = entry.nickname.at;
    }
    if (entry.section) {
      wire.section = entry.section.value;
      wire.section_at = entry.section.at;
    }
    penPals[id] = wire;
  }
  const wire: Record<string, unknown> = { pen_pals: penPals };
  if (document.order) wire.order = { ids: document.order.value, at: document.order.at };
  if (document.ownNickname) {
    wire.own = { nickname: document.ownNickname.value, nickname_at: document.ownNickname.at };
  }
  return wire;
}

/** Mac: `PenPalsDocument.merged` — per field, so one device's nickname and another's section both stay. */
export function mergePenPalsDocuments(local: PenPalsDocument, server: PenPalsDocument): PenPalsDocument {
  const penPals: Record<string, PenPalEntry> = { ...server.penPals };
  for (const [id, mine] of Object.entries(local.penPals)) {
    const theirs = server.penPals[id];
    penPals[id] = {
      nickname: later(mine.nickname, theirs?.nickname),
      section: later(mine.section, theirs?.section),
    };
  }
  return {
    penPals,
    order: later(local.order, server.order),
    ownNickname: later(local.ownNickname, server.ownNickname),
  };
}

function sameStamped<T>(a: Stamped<T> | undefined, b: Stamped<T> | undefined): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(a.value) === JSON.stringify(b.value) && a.at === b.at;
}

export function samePenPalsDocument(a: PenPalsDocument, b: PenPalsDocument): boolean {
  if (!sameStamped(a.order, b.order) || !sameStamped(a.ownNickname, b.ownNickname)) return false;
  const ids = new Set([...Object.keys(a.penPals), ...Object.keys(b.penPals)]);
  return [...ids].every(id => {
    const mine = a.penPals[id];
    const theirs = b.penPals[id];
    if (!mine || !theirs) return false;
    return sameStamped(mine.nickname, theirs.nickname) && sameStamped(mine.section, theirs.section);
  });
}

/**
 * Mac: `DocumentStamp.after` — now, or 1 ms after the latest stamp held, so an edit made
 * after a value another device stamped ahead with a wrong clock still wins.
 */
function stampAfter(times: number[], now: number): string {
  const latest = times.length ? Math.max(...times) : undefined;
  return new Date(latest === undefined ? now : Math.max(now, latest + 1)).toISOString();
}

function entryTimes(document: PenPalsDocument): number[] {
  const times: number[] = [];
  for (const entry of Object.values(document.penPals)) {
    if (entry.nickname) times.push(entry.nickname.time);
    if (entry.section) times.push(entry.section.time);
  }
  if (document.order) times.push(document.order.time);
  if (document.ownNickname) times.push(document.ownNickname.time);
  return times;
}

function pairKey(person: ImportedTimetable): string {
  return (person.penPal?.pairingId ?? "").toLowerCase();
}

/** A document without an order lists pen pals by the time they paired, on every device. */
function byPairing(penPals: ImportedTimetable[]): string[] {
  return penPals
    .map(person => {
      const time = person.penPal ? Date.parse(person.penPal.pairedAt) : Number.NaN;
      return { key: pairKey(person), at: Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY };
    })
    .sort((first, second) => first.at === second.at
      ? (first.key < second.key ? -1 : first.key > second.key ? 1 : 0)
      : first.at - second.at)
    .map(entry => entry.key);
}

function ordered(document: PenPalsDocument, ids: string[]): string[] {
  const given = new Set(ids);
  const listed = new Set<string>();
  const first = (document.order?.value ?? []).filter(id => given.has(id) && !listed.has(id) && (listed.add(id), true));
  return [...first, ...ids.filter(id => !listed.has(id))];
}

function isPlacement(value: string): value is ImportedPlacement {
  return value === "rotation" || value === "longPressMenu" || value === "other";
}

/**
 * Mac: `PenPalsDocument.applied(to:)` — the document orders pen pals among themselves;
 * an imported class table stays where it is. An empty nickname stands for none, so the
 * backend name (or student ID) shows.
 */
export function appliedToPeople(document: PenPalsDocument, people: ImportedTimetable[]): ImportedTimetable[] {
  const penPals = people.filter(person => person.penPal);
  const byKey = new Map<string, ImportedTimetable>();
  for (const person of penPals) {
    const entry = document.penPals[pairKey(person)];
    const nickname = entry?.nickname?.value ?? "";
    const section = entry?.section?.value;
    byKey.set(pairKey(person), {
      ...person,
      nickname: nickname ? nickname : penPalDefaultNickname(person),
      placement: section && isPlacement(section) ? section : (person.placement ?? firstSection),
    });
  }
  const inOrder = ordered(document, byPairing(penPals)).map(id => byKey.get(id));
  let index = 0;
  return people.map(person => person.penPal ? (inOrder[index++] ?? person) : person);
}

function setNickname(document: PenPalsDocument, id: string, nickname: string, stamp: string) {
  if ((document.penPals[id]?.nickname?.value ?? "") === nickname) return;
  const entry = document.penPals[id] ?? {};
  entry.nickname = { value: nickname, at: stamp, time: Date.parse(stamp) };
  document.penPals[id] = entry;
}

function setSection(document: PenPalsDocument, id: string, section: string, stamp: string) {
  if ((document.penPals[id]?.section?.value ?? firstSection) === section) return;
  const entry = document.penPals[id] ?? {};
  entry.section = { value: section, at: stamp, time: Date.parse(stamp) };
  document.penPals[id] = entry;
}

function recordOrder(document: PenPalsDocument, people: ImportedTimetable[], stamp: string) {
  const penPals = people.filter(person => person.penPal);
  const ids = penPals.map(pairKey);
  if (JSON.stringify(ordered(document, byPairing(penPals))) === JSON.stringify(ids)) return;
  document.order = {
    value: [...ids, ...(document.order?.value ?? []).filter(id => !ids.includes(id))],
    at: stamp,
    time: Date.parse(stamp),
  };
}

/** Mac: `PenPalsDocument.record` — every pen pal's list nickname/section, then the order. */
function recordPeople(document: PenPalsDocument, people: ImportedTimetable[], stamp: string) {
  for (const person of people) {
    if (!person.penPal) continue;
    setNickname(document, pairKey(person),
      person.nickname === penPalDefaultNickname(person) ? "" : person.nickname, stamp);
    setSection(document, pairKey(person), person.placement ?? firstSection, stamp);
  }
  recordOrder(document, people, stamp);
}

export interface OwnedPenPalsDocument {
  owner: string;
  document: Record<string, unknown>;
  unsent: boolean;
}

/** The registered personal-cache name of the stored document (docs/agents/personal-caches.md). */
export const penPalsDocumentCacheName = "tigersync/pen-pals.json";

/**
 * Older builds kept the document in a standalone `pen-pals-document.json` beside userData.
 * Move it into the personal caches at startup (deleting it when the registered copy already
 * exists, or when it cannot be moved), so no stale copy survives the shared sign-out clear.
 */
export function migrateLegacyPenPalsDocument(legacyPath: string, targetPath: string): void {
  try {
    if (!existsSync(legacyPath)) return;
    if (existsSync(targetPath)) {
      rmSync(legacyPath, { force: true });
      return;
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    renameSync(legacyPath, targetPath);
  } catch {
    try {
      rmSync(legacyPath, { force: true });
    } catch { /* nothing more can be done for the legacy copy */ }
  }
}

export function isOwnedPenPalsDocument(value: unknown): value is OwnedPenPalsDocument {
  return isRecord(value) && typeof value.owner === "string" && typeof value.unsent === "boolean" &&
    isRecord(value.document);
}

/**
 * What this device keeps of the `pen_pals` document (Mac `PenPalPreferences`): the stored
 * copy per account and whether a change here has yet to reach the server. Registered with
 * the shared personal caches (docs/agents/personal-caches.md), owner-keyed, and forgotten
 * when another student takes the document over — never applied across accounts. Unlike the
 * schedule display choices, which stay through a sign-out for the same student's return
 * (#206), an explicit sign-out forgets this document and its queued changes with the
 * account (`forgetAccount`, Mac `SignOutPlan`): what the server holds is re-fetched at the
 * next sign-in, and a discarded edit never resurrects.
 *
 * Like Mac, adopting a synced document and projecting it onto the drawn list is atomic with
 * respect to recording a local rename (`exclusive`): Mac applies the list before saving the
 * adopted document on one actor, so a rename can never stamp another pen pal's stale list
 * name over a name another device set.
 */
export class PenPalPreferencesStore {
  private readonly lockContext = new AsyncLocalStorage<true>();
  private lockTail: Promise<void> = Promise.resolve();

  constructor(
    private readonly cache: LocalCache<OwnedPenPalsDocument>,
    private readonly now: () => number = () => Date.now(),
    /** The drawn list, re-read inside the lock by `recordList` (Mac holds the list store). */
    private readonly readPeople?: () => Promise<ImportedTimetable[]>,
  ) {}

  /** Runs `operation` serialized against every other store mutation; re-entrant for the holder. */
  async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.lockContext.getStore()) return operation();
    let release!: () => void;
    const acquired = new Promise<void>(resolve => {
      release = resolve;
    });
    const previous = this.lockTail;
    this.lockTail = previous.then(() => acquired);
    await previous;
    try {
      return await this.lockContext.run(true, operation);
    } finally {
      release();
    }
  }

  /**
   * Mac `PenPalPreferences.forgetAccount`: clears the stored document and whether a change
   * waits to be sent. The cache serializes the clear behind writes already queued, and a
   * sync pass whose session has ended cannot rewrite it (`isCurrent` guards in `update`).
   */
  async forgetAccount(): Promise<void> {
    await this.exclusive(() => this.cache.clear());
  }

  private async savedFor(owner: string): Promise<OwnedPenPalsDocument | undefined> {
    const saved = (await this.cache.read())?.data;
    return saved?.owner === owner ? saved : undefined;
  }

  /** Takes `studentId` as the owner: another student's stored document is forgotten. */
  async adoptOwner(studentId: string, isCurrent: () => boolean): Promise<void> {
    return this.exclusive(() => this.adoptOwnerNow(studentId, isCurrent));
  }

  private async adoptOwnerNow(studentId: string, isCurrent: () => boolean): Promise<void> {
    const owner = accountCacheKey(studentId);
    const saved = (await this.cache.read())?.data;
    if (!isCurrent()) throw new Error("School session changed");
    if (!saved || saved.owner === owner) return;
    const stale = saved.owner;
    await this.cache.update(previous =>
      previous?.owner === stale ? { owner, document: {}, unsent: false } : undefined, undefined, isCurrent);
    if (!isCurrent()) throw new Error("School session changed");
  }

  async localDocument(owner: string): Promise<PenPalsDocument> {
    const saved = await this.savedFor(owner);
    return saved ? parsePenPalsDocument(saved.document) : emptyDocument;
  }

  /**
   * The student's own nickname as this device holds it; empty when none was set or it was
   * cleared — and empty when the session that asked is no longer current once the read
   * settles (docs/agents/personal-caches.md: recheck before returning personal data).
   */
  async ownNickname(studentId: string, isCurrent: () => boolean = () => true): Promise<string> {
    const saved = await this.savedFor(accountCacheKey(studentId));
    if (!isCurrent()) return "";
    return saved ? (parsePenPalsDocument(saved.document).ownNickname?.value ?? "") : "";
  }

  async unsentFor(studentId: string): Promise<boolean> {
    return (await this.savedFor(accountCacheKey(studentId)))?.unsent ?? false;
  }

  /**
   * What the sync sends (Mac `PenPalPreferences.document`): with nothing unsent, no
   * entries, so an entry the backend dropped for an ended pairing is not sent again;
   * with unsent changes, only the pairings this device currently lists.
   */
  async documentForSending(owner: string, currentPairingKeys: ReadonlySet<string>): Promise<PenPalsDocument> {
    const saved = await this.savedFor(owner);
    if (!saved) return emptyDocument;
    const stored = parsePenPalsDocument(saved.document);
    if (!saved.unsent) return { ...stored, penPals: {} };
    const penPals: Record<string, PenPalEntry> = {};
    for (const [id, entry] of Object.entries(stored.penPals)) {
      if (currentPairingKeys.has(id)) penPals[id] = entry;
    }
    return { ...stored, penPals };
  }

  /**
   * Takes the document as the server now holds it (Mac `PenPalPreferences.adopt`): merged
   * with what this device holds — a change made since the sync read it is stamped later
   * and stays — and nothing is left unsent once the two agree.
   */
  async adoptSynced(owner: string, synced: PenPalsDocument, isCurrent: () => boolean): Promise<PenPalsDocument> {
    return this.exclusive(() => this.adoptSyncedNow(owner, synced, isCurrent));
  }

  private async adoptSyncedNow(owner: string, synced: PenPalsDocument, isCurrent: () => boolean): Promise<PenPalsDocument> {
    const saved = await this.savedFor(owner);
    if (!isCurrent()) throw new Error("School session changed");
    const local = saved ? parsePenPalsDocument(saved.document) : emptyDocument;
    const merged = mergePenPalsDocuments(local, synced);
    const unsent = samePenPalsDocument(merged, synced) ? false : saved?.unsent ?? true;
    const wire = toWire(merged);
    if (!saved || JSON.stringify(wire) !== JSON.stringify(saved.document) || saved.unsent !== unsent) {
      await this.cache.update(previous => {
        if (previous && previous.owner !== owner) return saved ? undefined : { owner, document: wire, unsent };
        if (previous?.owner !== owner && saved) return undefined;
        return { owner, document: wire, unsent };
      }, undefined, isCurrent);
      if (!isCurrent()) throw new Error("School session changed");
    }
    return merged;
  }

  /**
   * Records the drawn list's pen pals in the document (Mac `recordList`, fired after a
   * rename or move on this device). Returns whether a change was queued to send. With a
   * drawn-list reader wired in, the list is re-read inside the lock — a snapshot taken
   * before a sync adopted another device's newer name must not stamp the stale name back —
   * and `people` is then only a fallback for callers without one.
   */
  async recordList(studentId: string, isCurrent: () => boolean, people: ImportedTimetable[] = []): Promise<boolean> {
    return this.exclusive(async () => {
      const drawn = this.readPeople ? await this.readPeople() : people;
      if (!isCurrent()) return false;
      return this.changeNow(studentId, isCurrent, (document, stamp) => recordPeople(document, drawn, stamp));
    });
  }

  /**
   * An imported class table that became a pen pal keeps its nickname, section and place,
   * stamped at the time they paired (Mac `keepImports`).
   */
  async keepImports(studentId: string, isCurrent: () => boolean, people: ImportedTimetable[],
    replacedKeys: ReadonlySet<string>): Promise<boolean> {
    return this.exclusive(() => this.changeNow(studentId, isCurrent, document => {
      for (const person of people) {
        if (!person.penPal || !replacedKeys.has(pairKey(person))) continue;
        const pairedTime = Date.parse(person.penPal.pairedAt);
        if (!Number.isFinite(pairedTime)) continue;
        const stamp = new Date(pairedTime).toISOString();
        const id = pairKey(person);
        const entry = document.penPals[id];
        if (!entry?.nickname) {
          setNickname(document, id,
            person.nickname === penPalDefaultNickname(person) ? "" : person.nickname, stamp);
        }
        if (!entry?.section) setSection(document, id, person.placement ?? firstSection, stamp);
        if ((document.order?.time ?? Number.NEGATIVE_INFINITY) < pairedTime) recordOrder(document, people, stamp);
      }
    }));
  }

  private async changeNow(studentId: string, isCurrent: () => boolean,
    edit: (document: PenPalsDocument, stamp: string) => void): Promise<boolean> {
    const owner = accountCacheKey(studentId);
    let queued = false;
    await this.cache.update(previous => {
      if (previous && previous.owner !== owner) return undefined;
      const document = previous ? parsePenPalsDocument(previous.document) : { penPals: {} };
      const before = JSON.stringify(toWire(document));
      const stamp = stampAfter(entryTimes(document), this.now());
      edit(document, stamp);
      const wire = toWire(document);
      if (JSON.stringify(wire) === before) return previous;
      queued = true;
      return { owner, document: wire, unsent: true };
    }, undefined, isCurrent);
    return queued && isCurrent();
  }
}

export type PenPalsDocumentSyncOutcome = "synced" | "deferred" | "skipped-session" | "failed";

class ConflictNotResolved extends Error {
  constructor() {
    super("pen_pals conflict not resolved");
  }
}

interface ServerDocument {
  object: Record<string, unknown>;
  revision: number;
}

/** Mac: `SettingsDocument.merging` — `updates` spliced over `existing`; unknown keys survive. */
function mergingObjects(
  updates: Record<string, unknown>, existing: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...existing };
  for (const [key, value] of Object.entries(updates)) {
    merged[key] = isRecord(value) && isRecord(merged[key]) ? mergingObjects(value, merged[key]) : value;
  }
  return merged;
}

/**
 * Runs one device's `pen_pals` sync (Mac `StampedDocumentSync` over `PenPalPreferences`):
 * read the server's copy, merge field by field, write what merged differs — spliced into
 * the server's object so fields this build does not know survive — merge once more with
 * the newer copy a 409 carries, then apply the merged document to the drawn people.
 * Failures throw into the pass (the queued changes stay unsent and the next pass retries),
 * as the schedule display sync's do.
 */
export class PenPalDocumentSync {
  constructor(
    private readonly client: TigerSyncClient,
    private readonly store: PenPalPreferencesStore,
    private readonly imports: ImportedTimetables,
    private readonly changed: () => void,
  ) {}

  async sync(session: SchoolSession, account: SyncAccount,
    cloudEnabled: boolean): Promise<PenPalsDocumentSyncOutcome> {
    try {
      await this.store.adoptOwner(session.studentId, account.isCurrent);
      checkSyncAccount(account);
      if (!cloudEnabled) return "deferred";
      await this.run(session, account);
      return "synced";
    } catch (error) {
      if (!account.isCurrent()) return "skipped-session";
      throw error;
    }
  }

  private async readServer(account: SyncAccount): Promise<ServerDocument | null> {
    try {
      const envelope = await this.client.request(account, `/settings/${penPalsDocumentNamespace}`);
      checkSyncAccount(account);
      if (!isRecord(envelope.document) || !isRevision(envelope.revision)) {
        throw new Error("Invalid pen_pals document");
      }
      return { object: envelope.document, revision: envelope.revision };
    } catch (error) {
      if (error instanceof TigerSyncError && error.status === 404 && error.code === "settings_document_not_found") {
        return null;
      }
      throw error;
    }
  }

  private async applyToPeople(session: SchoolSession, account: SyncAccount, document: PenPalsDocument) {
    let drew = false;
    const applied = await this.imports.replace(session, people => {
      const next = appliedToPeople(document, people);
      drew = JSON.stringify(next.map(person => [person.id, person.nickname, person.placement])) !==
        JSON.stringify(people.map(person => [person.id, person.nickname, person.placement]));
      return next;
    });
    if (applied && drew && account.isCurrent()) this.changed();
  }

  private async run(session: SchoolSession, account: SyncAccount): Promise<void> {
    const owner = accountCacheKey(session.studentId);
    let current = await this.readServer(account);
    for (let attempt = 0; attempt <= 1; attempt++) {
      checkSyncAccount(account);
      const existing = current?.object ?? {};
      const server = parsePenPalsDocument(existing);
      const saved = await this.imports.readAll();
      checkSyncAccount(account);
      const keys = new Set((saved?.people ?? []).filter(person => person.penPal).map(pairKey));
      const local = await this.store.documentForSending(owner, keys);
      checkSyncAccount(account);
      const merged = mergePenPalsDocuments(local, server);
      if (samePenPalsDocument(merged, server)) {
        await this.adoptAndApply(session, account, owner, merged);
        return;
      }
      const written = mergingObjects(toWire(merged), existing);
      let acknowledgement: Record<string, unknown>;
      try {
        acknowledgement = await this.client.request(account, `/settings/${penPalsDocumentNamespace}`, {
          method: "PUT",
          body: () => ({ schema_version: 1, document: written, base_revision: current?.revision ?? null }),
        });
      } catch (error) {
        const conflict = conflictDocument(error);
        if (!conflict) throw error;
        checkSyncAccount(account);
        current = conflict;
        continue;
      }
      checkSyncAccount(account);
      // Mac `SettingsDocumentClient.write` requires a revision in a successful PUT answer:
      // a 200 {} that recorded nothing leaves the edit unsent (and unadopted) for the next pass.
      if (!isRevision(acknowledgement.revision)) {
        throw new Error("Invalid pen_pals write acknowledgement");
      }
      await this.adoptAndApply(session, account, owner, merged);
      return;
    }
    throw new ConflictNotResolved();
  }

  private async adoptAndApply(session: SchoolSession, account: SyncAccount, owner: string,
    merged: PenPalsDocument) {
    // Adopting and projecting are one atomic step against a local rename (see the store):
    // a rename queued meanwhile re-reads the projected list when it gets the lock.
    await this.store.exclusive(async () => {
      const before = (await this.store.localDocument(owner)).ownNickname?.value ?? "";
      const adopted = await this.store.adoptSynced(owner, merged, account.isCurrent);
      await this.applyToPeople(session, account, adopted);
      // The own nickname shows in the title/menu but is no person's shape, so a change to it
      // alone still has to reach the renderer (which re-reads people and the own nickname).
      if ((adopted.ownNickname?.value ?? "") !== before && account.isCurrent()) this.changed();
    });
  }
}

function conflictDocument(error: unknown): ServerDocument | undefined {
  if (!(error instanceof TigerSyncError) || error.status !== 409) return undefined;
  const server = error.body?.server;
  if (!isRecord(server) || !isRecord(server.document) || !isRevision(server.revision)) return undefined;
  return { object: server.document, revision: server.revision };
}
