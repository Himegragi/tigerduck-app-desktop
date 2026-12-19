import { isNetworkUnavailable } from "../network-unavailable";
import {
  TigerSyncDecodeError, TigerSyncError, TigerSyncNotSignedIn, TigerSyncTransportError, type SyncAccount,
} from "./client";

/**
 * Whether this device applied a sync answer it read, reported to `POST /v4/sync/applied`
 * (Mac `SyncApplyReport`). Nothing waits on it: a refused report is dropped, never shown.
 *
 * The coordinator settles each pass through {@link decideSyncApplyReport} after every
 * step of the pass has settled (Mac `SyncApplyReport.afterSettings`): the device
 * preferences write and the `schedule_display` (#206) and `pen_pals` (#219) document
 * syncs each feed the
 * settings marks from that same pass's actual result. A settings step that completed
 * and failed reports `settings`; one that was deferred or lost to a transport failure
 * owes a verdict (`settingsPending` below), so no applied report is sent early. That
 * matches Mac `ChangeFeedPull`, where only a failed settings reconcile leaves settings
 * owed and a deferred one waits for the pass that finally settles it.
 */
export type SyncApplyFailureCode = "decode" | "apply" | "settings";

/** The backend keeps every report and takes 30 from a device an hour; Mac repeats after 10 minutes. */
export const syncApplyRepeatAfterMs = 10 * 60_000;

/** What one sync pass read and applied, shared by the client reads and the two reconcilers. */
export class SyncApplyTracker {
  /** A sync answer (full snapshot or change page) was received and understood. */
  readAnswer = false;
  /** A received answer was applied locally, or its revision advance was recorded. */
  appliedAnswer = false;
  /** Related settings processing owed by this pass did not finish. */
  settingsFailed = false;
  /**
   * A settings step of this pass still owes an answer (deferred while TigerSync is
   * off, or lost to a transport failure the next pass retries), so the pass settles
   * with no report yet rather than a premature applied/settings verdict.
   */
  settingsPending = false;
  /** Whether the roster upload completed, became unnecessary, or still owes a response. */
  rosterUpload?: "settled" | "pending";
}

const trackers = new WeakMap<SyncAccount, SyncApplyTracker>();

export function trackSyncApply(account: SyncAccount) {
  const tracker = trackers.get(account) ?? new SyncApplyTracker();
  trackers.set(account, tracker);
  return tracker;
}

function trackerFor(account: SyncAccount) {
  let tracker = trackers.get(account);
  if (!tracker) tracker = trackSyncApply(account);
  return tracker;
}

export function noteSyncAnswerRead(account: SyncAccount) {
  trackerFor(account).readAnswer = true;
}

export function noteSyncApplied(account: SyncAccount) {
  trackerFor(account).appliedAnswer = true;
}

/** Marks the pass's settings processing as not finished. */
export function noteSyncSettingsFailed(account: SyncAccount) {
  trackerFor(account).settingsFailed = true;
}

/** Marks the pass's settings processing as still owed: no report settles until it does. */
export function noteSyncSettingsPending(account: SyncAccount) {
  trackerFor(account).settingsPending = true;
}

/**
 * Why an answer was not applied. A decode failure is reported even before an answer was
 * read; any other failure is "apply" only once one was read, and a lost connection or an
 * HTTP refusal is never an apply failure, since the next sync retries it.
 */
export function syncApplyFailureCode(
  error: unknown, afterRead: boolean,
): SyncApplyFailureCode | undefined {
  if (error instanceof TigerSyncDecodeError || error instanceof SyntaxError) return "decode";
  if (error instanceof TigerSyncTransportError || isNetworkUnavailable(error)) return undefined;
  if (error instanceof TigerSyncError || error instanceof TigerSyncNotSignedIn) return undefined;
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return undefined;
  }
  return afterRead ? "apply" : undefined;
}

/**
 * The report for a settled pass: a failure code, `null` for applied, or `undefined` for
 * no report. A pass whose application waits on a student decision (`deferred`) reports
 * nothing yet; the pass that finally applies the answer reports then. Decode outranks
 * apply, which outranks settings, as on Mac.
 */
export function decideSyncApplyReport(
  failures: readonly unknown[], tracker: SyncApplyTracker, deferred: boolean,
): SyncApplyFailureCode | null | undefined {
  if (deferred) return undefined;
  const codes = failures
    .map((error) => syncApplyFailureCode(error, tracker.readAnswer))
    .filter((code): code is SyncApplyFailureCode => code !== undefined);
  if (codes.includes("decode")) return "decode";
  if (codes.includes("apply")) return "apply";
  if (!tracker.appliedAnswer) return undefined;
  if (tracker.settingsPending || tracker.rosterUpload === "pending") return undefined;
  return tracker.settingsFailed ? "settings" : null;
}
