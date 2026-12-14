import { isNetworkUnavailable } from "../network-unavailable";
import { TigerSyncDecodeError, TigerSyncError, TigerSyncNotSignedIn, type SyncAccount } from "./client";

/**
 * Whether this device applied a sync answer it read, reported to `POST /v4/sync/applied`
 * (Mac `SyncApplyReport`). Nothing waits on it: a refused report is dropped, never shown.
 *
 * Settings seam for #206 (merged separately): the coordinator settles each pass through
 * {@link decideSyncApplyReport}. When the #206 settings-document sync runs in a pass, the
 * merger must call {@link noteSyncSettingsFailed} on that pass's account if the document
 * sync failed or still owes a send, before the pass settles. A document sync that was
 * merely deferred (skipped, or waiting on a pending push) does not call it, matching Mac's
 * `ChangeFeedPull`, where only a failed reconcile leaves settings owed. Today the device
 * preferences write in the coordinator is the pass's settings processing and feeds the
 * same mark.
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

/** Marks the pass's settings processing as not finished; see the seam note above. */
export function noteSyncSettingsFailed(account: SyncAccount) {
  trackerFor(account).settingsFailed = true;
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
  if (isNetworkUnavailable(error)) return undefined;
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
  return tracker.settingsFailed ? "settings" : null;
}
