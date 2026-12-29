import { accountCacheKey } from "../account-cache-key";
import type { DeviceSettingsStore } from "../device-settings";
import type { LocalCache } from "../local-cache";
import type { SchoolSession } from "../school/school-login";
import {
  defaultDeviceSettings,
  scheduleDisplaySettingKeys,
  scheduleDisplayWireKeys,
  type ScheduleDisplaySettingKey,
} from "../../shared/device-settings";
import { isRecord } from "../timetable/course-selection";
import { checkSyncAccount, isRevision, TigerSyncDecodeError, TigerSyncError, type SyncAccount, type TigerSyncClient } from "./client";

/**
 * The class-table display choices, synced per student as the `schedule_display` settings
 * document (Mac: `ScheduleDisplay` over `StampedDocumentBox<ScheduleDisplayDocument>`).
 * Each known value carries the time it was set; values this build cannot read — another
 * platform's `pin_today` written as text, a stamp without a time, a field it does not know —
 * read as absent here and survive writes untouched (Mac: `SettingsDocument.merging`).
 */

export const scheduleDisplayNamespace = "schedule_display";

const flagWireKeys = [
  ...Object.values(scheduleDisplayWireKeys),
  "pin_today",
] as const;
const cardTextScaleWireKey = "card_text_scale";

interface Stamped<T> {
  value: T;
  /** The stamp text as written, sent back unchanged (Mac: `DocumentStamp.text`). */
  at: string;
  time: number;
}

export interface ScheduleDisplayDocument {
  flags: Partial<Record<string, Stamped<boolean>>>;
  cardTextScale?: Stamped<number>;
}

const emptyDocument: ScheduleDisplayDocument = { flags: {} };

function stampTime(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const time = Date.parse(text);
  return Number.isFinite(time) ? time : undefined;
}

function stampedBool(entry: unknown): Stamped<boolean> | undefined {
  if (!isRecord(entry) || typeof entry.value !== "boolean") return undefined;
  const time = stampTime(entry.at);
  return time === undefined ? undefined : { value: entry.value, at: entry.at as string, time };
}

function stampedNumber(entry: unknown): Stamped<number> | undefined {
  if (!isRecord(entry) || typeof entry.value !== "number" || !Number.isFinite(entry.value)) return undefined;
  const time = stampTime(entry.at);
  return time === undefined ? undefined : { value: entry.value, at: entry.at as string, time };
}

/** Mac: `ScheduleDisplayDocument.init(json:)` — an unreadable entry reads as absent. */
export function parseScheduleDisplay(object: Record<string, unknown>): ScheduleDisplayDocument {
  const flags: ScheduleDisplayDocument["flags"] = {};
  for (const key of flagWireKeys) {
    const stamped = stampedBool(object[key]);
    if (stamped) flags[key] = stamped;
  }
  const document: ScheduleDisplayDocument = { flags };
  const cardTextScale = stampedNumber(object[cardTextScaleWireKey]);
  if (cardTextScale) document.cardTextScale = cardTextScale;
  return document;
}

function toWire(document: ScheduleDisplayDocument): Record<string, { value: unknown; at: string }> {
  const object: Record<string, { value: unknown; at: string }> = {};
  for (const [key, stamped] of Object.entries(document.flags)) {
    if (stamped) object[key] = { value: stamped.value, at: stamped.at };
  }
  if (document.cardTextScale) {
    object[cardTextScaleWireKey] = { value: document.cardTextScale.value, at: document.cardTextScale.at };
  }
  return object;
}

function later<T>(local: Stamped<T> | undefined, server: Stamped<T> | undefined): Stamped<T> | undefined {
  if (!local) return server;
  if (!server) return local;
  // Mac: `StampedValue.later` — the later stamp wins, a tie keeps the server's.
  return local.time > server.time ? local : server;
}

/** Mac: `ScheduleDisplayDocument.merged` — per field, so changes to different fields both stay. */
export function mergeScheduleDisplay(local: ScheduleDisplayDocument, server: ScheduleDisplayDocument): ScheduleDisplayDocument {
  const flags: ScheduleDisplayDocument["flags"] = {};
  for (const key of [...new Set([...Object.keys(local.flags), ...Object.keys(server.flags)])]) {
    const stamped = later(local.flags[key], server.flags[key]);
    if (stamped) flags[key] = stamped;
  }
  const document: ScheduleDisplayDocument = { flags };
  const cardTextScale = later(local.cardTextScale, server.cardTextScale);
  if (cardTextScale) document.cardTextScale = cardTextScale;
  return document;
}

function sameStamped<T>(a: Stamped<T> | undefined, b: Stamped<T> | undefined): boolean {
  if (!a || !b) return a === b;
  return a.value === b.value && a.at === b.at;
}

function sameDocument(a: ScheduleDisplayDocument, b: ScheduleDisplayDocument): boolean {
  if (!sameStamped(a.cardTextScale, b.cardTextScale)) return false;
  const keys = new Set([...Object.keys(a.flags), ...Object.keys(b.flags)]);
  return [...keys].every((key) => sameStamped(a.flags[key], b.flags[key]));
}

/**
 * Mac: `DocumentStamp.after` — now, or 1 ms after the latest stamp held, so an edit made after
 * a value another device stamped ahead with a wrong clock still wins.
 */
function stampAfter(times: number[], now: number): string {
  const latest = times.length ? Math.max(...times) : undefined;
  return new Date(latest === undefined ? now : Math.max(now, latest + 1)).toISOString();
}

function entryTimes(document: ScheduleDisplayDocument): number[] {
  return [
    ...Object.values(document.flags).filter((stamped): stamped is Stamped<boolean> => stamped !== undefined).map((stamped) => stamped.time),
    ...(document.cardTextScale ? [document.cardTextScale.time] : []),
  ];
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

/** Mac: `SettingsDocument.removing` — keys `all` has and `kept` lacks go, at any depth. */
function removingObjects(
  all: Record<string, unknown>, kept: Record<string, unknown>, stored: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...stored };
  for (const [key, value] of Object.entries(all)) {
    if (!(key in kept)) {
      delete result[key];
    } else if (isRecord(value) && isRecord(kept[key]) && isRecord(result[key])) {
      result[key] = removingObjects(value, kept[key], result[key]);
    }
  }
  return result;
}

/** The choices as the device settings show them: each field's value, or its default (Mac: `isOn`). */
function effectiveValues(document: ScheduleDisplayDocument): Record<ScheduleDisplaySettingKey, boolean> {
  const values = {} as Record<ScheduleDisplaySettingKey, boolean>;
  for (const key of scheduleDisplaySettingKeys) {
    values[key] = document.flags[scheduleDisplayWireKeys[key]]?.value ?? defaultDeviceSettings[key];
  }
  return values;
}

interface OwnedScheduleDisplay {
  owner: string;
  document: Record<string, { value: unknown; at: string }>;
  unsent: boolean;
}

export function isOwnedScheduleDisplay(value: unknown): value is OwnedScheduleDisplay {
  return isRecord(value) && typeof value.owner === "string" && typeof value.unsent === "boolean" &&
    isRecord(value.document) &&
    Object.values(value.document).every((entry) =>
      isRecord(entry) && "value" in entry && stampTime(entry.at) !== undefined);
}

/**
 * What the device keeps of the `schedule_display` document, and what it shows. Like the Mac
 * app's account keys it is kept outside the personal caches: it stays through a voluntary sign-out for
 * the same student's return, unsent changes included, and is forgotten when another student
 * signs in (`DisplayChoicesOwner`). It is never adopted across accounts.
 */
export class ScheduleDisplayStore {
  constructor(
    private readonly cache: LocalCache<OwnedScheduleDisplay>,
    private readonly deviceSettings: DeviceSettingsStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async savedFor(owner: string): Promise<OwnedScheduleDisplay | undefined> {
    const saved = (await this.cache.read())?.data;
    return saved?.owner === owner ? saved : undefined;
  }

  async localDocument(owner: string): Promise<ScheduleDisplayDocument> {
    const saved = await this.savedFor(owner);
    return saved ? parseScheduleDisplay(saved.document) : emptyDocument;
  }

  /** #262: a remote sign-out also discards edits that would otherwise sync on the next sign-in. */
  async forgetRevoked(studentId: string) {
    const saved = await this.cache.read();
    if (saved && saved.data.owner !== accountCacheKey(studentId)) return;
    // Reset the device copy first. Without a document, adoptOwner seeds from these values.
    await this.deviceSettings.applyScheduleDisplay(effectiveValues(emptyDocument));
    await this.cache.clear();
  }

  /**
   * Takes `studentId` as the document's owner before a pass reads or writes it. The owner's own
   * document is shown again (healing a device-settings file that could not be read at launch);
   * with no document yet, choices this device already held — the upgrade — are seeded, stamped
   * now, only where they differ from the defaults; another student's document is forgotten and
   * the defaults shown, as the Mac app forgets at that student's sign-in.
   */
  async adoptOwner(studentId: string, isCurrent: () => boolean): Promise<void> {
    const owner = accountCacheKey(studentId);
    const saved = await this.cache.read();
    if (!isCurrent()) throw new Error("School session changed");
    const stored = saved?.data;
    if (stored?.owner === owner) {
      await this.deviceSettings.applyScheduleDisplay(effectiveValues(parseScheduleDisplay(stored.document)));
      return;
    }
    if (stored) {
      await this.cache.update((previous) =>
        previous?.owner === stored.owner ? { owner, document: {}, unsent: false } : undefined, undefined, isCurrent);
      if (!isCurrent()) throw new Error("School session changed");
      await this.deviceSettings.applyScheduleDisplay(effectiveValues(emptyDocument));
      return;
    }
    const current = this.deviceSettings.get();
    const document: ScheduleDisplayDocument = { flags: {} };
    const stamp = stampAfter([], this.now());
    for (const key of scheduleDisplaySettingKeys) {
      if (current[key] !== defaultDeviceSettings[key]) {
        document.flags[scheduleDisplayWireKeys[key]] = { value: current[key], at: stamp, time: Date.parse(stamp) };
      }
    }
    await this.cache.update((previous) => previous ?? { owner, document: toWire(document), unsent: Object.keys(document.flags).length > 0 },
      undefined, isCurrent);
    if (!isCurrent()) throw new Error("School session changed");
  }

  /**
   * Records one choice on this device (Mac: `ScheduleDisplay.set`): stamped after every value
   * held, saved as unsent, and shown. A choice already in effect stamps nothing. With no owner
   * yet the choice is only a device setting, to be seeded at the first sign-in. Returns whether
   * a change was queued.
   */
  async change(key: ScheduleDisplaySettingKey, value: boolean): Promise<boolean> {
    const saved = (await this.cache.read())?.data;
    if (!saved) {
      await this.deviceSettings.applyScheduleDisplay({ [key]: value });
      return false;
    }
    const owner = saved.owner;
    // Apply the edit to the document the cache holds inside the queued update (Mac
    // `StampedDocumentBox.change` edits the current document): two switches changed
    // together each build on the other's saved choice instead of overwriting it.
    let persisted = false;
    let alreadyInEffect = false;
    await this.cache.update((previous) => {
      if (previous?.owner !== owner) return undefined;
      const document = parseScheduleDisplay(previous.document);
      if (effectiveValues(document)[key] === value) {
        alreadyInEffect = true;
        return undefined;
      }
      const stamp = stampAfter(entryTimes(document), this.now());
      document.flags[scheduleDisplayWireKeys[key]] = { value, at: stamp, time: Date.parse(stamp) };
      persisted = true;
      return { owner, document: toWire(document), unsent: true };
    });
    if (alreadyInEffect) {
      await this.deviceSettings.applyScheduleDisplay({ [key]: value });
      return false;
    }
    if (!persisted) return false;
    await this.deviceSettings.applyScheduleDisplay({ [key]: value });
    return true;
  }

  /**
   * Takes the document as the server now holds it (Mac: `StampedDocumentBox.adopt`): merged with
   * what this device holds — a change made since the sync read it is stamped later and stays —
   * and nothing is left unsent once the two agree.
   */
  async adoptSynced(owner: string, synced: ScheduleDisplayDocument, isCurrent: () => boolean): Promise<void> {
    const saved = await this.savedFor(owner);
    if (!isCurrent()) throw new Error("School session changed");
    const local = saved ? parseScheduleDisplay(saved.document) : emptyDocument;
    const merged = mergeScheduleDisplay(local, synced);
    const unsent = sameDocument(merged, synced) ? false : saved?.unsent ?? true;
    if (!saved || JSON.stringify(toWire(merged)) !== JSON.stringify(saved.document) || saved.unsent !== unsent) {
      const wire = toWire(merged);
      let written = false;
      await this.cache.update((previous) => {
        // Another student's document is never overwritten by this sync, however it got there.
        if (previous?.owner !== owner && (previous || saved)) return undefined;
        written = true;
        return { owner, document: wire, unsent };
      }, undefined, isCurrent);
      if (!isCurrent() || !written) throw new Error("School session changed");
    }
    if (!isCurrent()) throw new Error("School session changed");
    await this.deviceSettings.applyScheduleDisplay(effectiveValues(merged));
  }

  /** Whether a change made here has yet to reach the server (Mac: `hasUnsentChanges`). */
  async unsentFor(studentId: string): Promise<boolean> {
    return (await this.savedFor(accountCacheKey(studentId)))?.unsent ?? false;
  }
}

/**
 * How a `schedule_display` sync ended, returned to the pass that ran it: `synced` — the
 * server holds the merged document and nothing is unsent; `deferred` — TigerSync is off,
 * so the queued changes wait (re-enabling sync runs a pass that sends them);
 * `skipped-session` — the sign-in changed under the run; `failed` — reading or writing
 * failed and the error was thrown into that pass's failures, so the next pass retries.
 */
export type ScheduleDisplaySyncOutcome = "synced" | "deferred" | "skipped-session" | "failed";

class ConflictNotResolved extends Error {
  constructor() {
    super("schedule_display conflict not resolved");
  }
}

interface ServerDocument {
  object: Record<string, unknown>;
  revision: number;
}

/**
 * Runs one device's `schedule_display` sync (Mac: `StampedDocumentSyncer` over
 * `StampedDocumentSync.sync`): read the server's copy, merge field by field, write what merged
 * differs — spliced into the server's object so fields this build does not know survive — and
 * merge once more with the newer copy a 409 carries. One run at a time is the caller's
 * (the coordinator's), as on the Mac.
 */
export class ScheduleDisplaySync {
  constructor(
    private readonly client: TigerSyncClient,
    private readonly store: ScheduleDisplayStore,
  ) {}

  async sync(session: SchoolSession, account: SyncAccount, cloudEnabled: boolean): Promise<ScheduleDisplaySyncOutcome> {
    try {
      await this.store.adoptOwner(session.studentId, account.isCurrent);
      checkSyncAccount(account);
      if (!cloudEnabled) return "deferred";
      await this.run(accountCacheKey(session.studentId), account);
      return "synced";
    } catch (error) {
      if (!account.isCurrent()) return "skipped-session";
      throw error;
    }
  }

  private async readServer(account: SyncAccount): Promise<ServerDocument | null> {
    try {
      const envelope = await this.client.request(account, `/settings/${scheduleDisplayNamespace}`);
      checkSyncAccount(account);
      if (!isRecord(envelope.document) || !isRevision(envelope.revision)) {
        throw new Error("Invalid schedule_display document");
      }
      return { object: envelope.document, revision: envelope.revision };
    } catch (error) {
      // Mac: a 404 saying the document was never written reads as an empty one.
      if (error instanceof TigerSyncError && error.status === 404 && error.code === "settings_document_not_found") {
        return null;
      }
      throw error;
    }
  }

  private async run(owner: string, account: SyncAccount): Promise<void> {
    let current = await this.readServer(account);
    for (let attempt = 0; attempt <= 1; attempt++) {
      checkSyncAccount(account);
      const existing = current?.object ?? {};
      const server = parseScheduleDisplay(existing);
      const local = await this.store.localDocument(owner);
      checkSyncAccount(account);
      const merged = mergeScheduleDisplay(local, server);
      if (sameDocument(merged, server)) {
        await this.store.adoptSynced(owner, merged, account.isCurrent);
        return;
      }
      const update = toWire(merged);
      const written = removingObjects(toWire(merged), update, mergingObjects(update, existing));
      let answer: Record<string, unknown>;
      try {
        answer = await this.client.request(account, `/settings/${scheduleDisplayNamespace}`, {
          method: "PUT",
          body: () => ({
            schema_version: 1,
            document: written,
            base_revision: current?.revision ?? null,
          }),
        });
      } catch (error) {
        const conflict = conflictDocument(error);
        if (!conflict) throw error;
        checkSyncAccount(account);
        current = conflict;
        continue;
      }
      checkSyncAccount(account);
      // A successful PUT must acknowledge the write with its revision (Mac
      // `SettingsDocumentClient.write`): without one the edit stays unsent locally,
      // this pass's settings step fails, and the next pass retries the write.
      if (!isRevision(answer.revision)) {
        throw new TigerSyncDecodeError("Invalid schedule_display write response");
      }
      await this.store.adoptSynced(owner, merged, account.isCurrent);
      return;
    }
    throw new ConflictNotResolved();
  }
}

function conflictDocument(error: unknown): ServerDocument | undefined {
  if (!(error instanceof TigerSyncError) || error.status !== 409) return undefined;
  const server = error.body?.server;
  if (!isRecord(server) || !isRecord(server.document) || !isRevision(server.revision)) return undefined;
  return { object: server.document, revision: server.revision };
}
