import { net } from "electron";
import { IPC_CHANNELS } from "../../shared/desktop-api";
import { classTablePreferences, syncEnabled } from "../../shared/tigersync";
import type { BackendSession } from "../backend-session";
import type { DesktopWindows } from "../desktop-windows";
import type { SchoolLogin, SchoolSession } from "../school/school-login";
import type { SyncOutcome, SyncStatusSource } from "../sync-status";
import type { AssignmentMarkSync } from "./assignment-marks";
import type { SyncOffSwitch, TigerSyncPreferences } from "../../shared/tigersync";
import {
  checkSyncAccount, describeSyncError, TigerSyncDecodeError, TigerSyncError, TigerSyncNotSignedIn,
  TigerSyncTransportError, type SyncAccount, type TigerSyncClient,
} from "./client";
import type { CourseSync } from "./courses";
import type { DeviceRegistration } from "./device-registration";
import type { PenPalDocumentSync } from "./pen-pals-document";
import type { ScheduleDisplaySync } from "./schedule-display";
import type { TigerSyncSettings } from "./settings";
import {
  decideSyncApplyReport, noteSyncSettingsFailed, noteSyncSettingsPending, syncApplyFailureCode,
  syncApplyRepeatAfterMs, trackSyncApply, type SyncApplyFailureCode,
} from "./sync-apply-report";
import type { SyncPass } from "./sync-pass";

const syncInterval = 60_000;
// Mac's RevisionPollSchedule.failureCap: each failed pass doubles the wait, up to five minutes.
const failureCap = 5 * 60_000;

/** Report the effective class-table choice while retaining the student's assignment switch locally. */
function devicePreferences(preferences: TigerSyncPreferences) {
  return { ...preferences, sync_assignments: preferences.sync_courses && preferences.sync_assignments };
}

/**
 * Settles a failed settings step of a pass (the device preferences write or a settings
 * document): an explicit server reply (HTTP refusal), an undecodable reply, or a local
 * settings application failure marks settings failed; a transport failure (no complete
 * reply), timeout, abort, or missing sign-in stays pending until a later pass settles it.
 */
function noteSettingsError(account: SyncAccount, error: unknown) {
  if (error instanceof TigerSyncTransportError || error instanceof TigerSyncNotSignedIn) {
    noteSyncSettingsPending(account);
  } else if (error instanceof TigerSyncDecodeError || error instanceof TigerSyncError ||
      syncApplyFailureCode(error, true) !== undefined) {
    noteSyncSettingsFailed(account);
  } else {
    noteSyncSettingsPending(account);
  }
}

export class TigerSyncCoordinator {
  private pending?: { controller: AbortController; result: Promise<void> };
  private requested?: "manual" | "scheduled";
  private reported?: { session: SchoolSession; preferences: string };
  private lastApplyReport?: { session: SchoolSession; code: SyncApplyFailureCode | null; at: number };
  /**
   * An applied answer awaiting settings or a roster upload. The pass that
   * completes the work reports the verdict even when the revision is unchanged.
   */
  private owedApplyReport?: { session: SchoolSession; readAnswer: boolean; rosterUploadPending: boolean };
  private stopped = false;
  private failedPasses = 0;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly windows: DesktopWindows,
    private readonly school: SchoolLogin,
    private readonly backend: BackendSession,
    private readonly client: TigerSyncClient,
    private readonly settings: TigerSyncSettings,
    private readonly courses: CourseSync,
    private readonly marks: AssignmentMarkSync,
    private readonly status: SyncStatusSource,
    private readonly device: DeviceRegistration,
    private readonly isPaused: () => boolean,
    private readonly scheduleDisplay?: ScheduleDisplaySync,
    /** The synced `pen_pals` document (#219); its outcome settles settings like `schedule_display`. */
    private readonly penPalsDocument?: PenPalDocumentSync,
    /** Read-only pen pal passes (#216); runs inside this pass's coalescing, never beside it. */
    private readonly penPals?: (pass: SyncPass, preferences: TigerSyncPreferences) => Promise<void>,
  ) {
    this.schedule();
    windows.onAllClosed(() => {
      this.stopped = true;
      clearTimeout(this.timer);
      this.clear();
    });
  }

  /** Sets the next try the app makes by itself; a `request` from elsewhere never waits for it. */
  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.schedule();
      void this.request(false, true);
    }, net.isOnline() ? Math.min(failureCap, syncInterval * 2 ** this.failedPasses) : syncInterval);
    this.timer.unref();
  }

  /**
   * A failure puts the next try further off, and a success brings the usual interval back. Like
   * Mac's RevisionPoller, once a wait is running only the app's own try at its end lengthens the
   * next one: a launch, or a student refreshing during an outage, asks for passes of its own, and
   * their failures leave the next try where it is.
   */
  private settle(failed: boolean, scheduled = false) {
    if (!failed && !this.failedPasses) return;
    if (failed && this.failedPasses && !scheduled) return;
    this.failedPasses = failed ? this.failedPasses + 1 : 0;
    if (!this.stopped) this.schedule();
  }

  cancel() {
    this.pending?.controller.abort();
    this.requested = undefined;
  }

  resetConflict() {
    this.courses.resetConflict();
    this.marks.resetConflict();
  }

  clear() {
    this.cancel();
    this.courses.clear();
    this.marks.resetConflict();
    this.reported = undefined;
    this.lastApplyReport = undefined;
    this.owedApplyReport = undefined;
    this.settle(false);
  }

  /**
   * Turns a pausing switch off only after the backend took the change (#218; Mac
   * `PushRegistrationService.confirmOff`): one preferences PATCH carrying the new values, and
   * the local setting follows in the same turn, before any queued write can send it as still
   * on. A refused or lost answer leaves the local switches untouched, so the student stays on
   * the setting the backend still holds. Like Mac, the answer must carry the affected field
   * explicitly false: an absent, wrongly typed, or still-on field is not a taken change. The
   * sent preferences are marked reported, as a pass
   * that sent them would, so confirming never sends the same change twice.
   */
  async confirmOff(which: SyncOffSwitch): Promise<TigerSyncPreferences> {
    const session = this.school.getSession();
    if (!session) throw new Error("School session changed");
    const controller = new AbortController();
    const account: SyncAccount = {
      studentId: session.studentId,
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted && this.school.getSession() === session,
    };
    const { value: preferences } = await this.settings.read(session.studentId, account.isCurrent);
    checkSyncAccount(account);
    await this.resumeBackend(session, account);
    const patch: Partial<TigerSyncPreferences> = which === "tigerSync"
      ? { cloud_sync_enabled: false }
      : classTablePreferences(false);
    const merged: TigerSyncPreferences = { ...preferences, ...patch };
    const field = which === "tigerSync" ? "cloud_sync_enabled" : "sync_courses";
    const answer = await this.client.request(account, (id) => `/devices/${encodeURIComponent(id)}/preferences`, {
      method: "PATCH", body: () => devicePreferences(merged),
    });
    checkSyncAccount(account);
    if (answer[field] !== false) {
      throw new Error("TigerSync preferences not taken by the server");
    }
    await this.settings.change(session.studentId, patch, account.isCurrent);
    checkSyncAccount(account);
    const { value } = await this.settings.read(session.studentId, account.isCurrent);
    this.reported = { session, preferences: JSON.stringify(value) };
    // Clears the error of an earlier refused change. Like Mac, only a registration makes it complete.
    if (this.device.isRegistered) this.status.registered();
    return value;
  }

  notifyAssignmentMarks() {
    this.windows.broadcast(IPC_CHANNELS.assignmentMarksSynced);
  }

  /** `scheduled` marks the try the app makes by itself once a wait is over. */
  async request(followUpIfBusy = true, scheduled = false) {
    if (this.isPaused() || this.stopped) return;
    if (this.pending) {
      // The pending pass may have started before the scheduled poll came due and used
      // authorization that has since expired. Run the scheduled poll after that pass.
      if (scheduled) {
        this.requested = "scheduled";
        return;
      }
      if (followUpIfBusy || this.pending.controller.signal.aborted) {
        this.requested ??= "manual";
        return;
      }
      return this.pending.result;
    }
    const session = this.school.getSession();
    if (!session || !net.isOnline()) return;

    const controller = new AbortController();
    const account: SyncAccount = {
      studentId: session.studentId,
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted && this.school.getSession() === session,
    };
    // Like Mac's noteSyncResult, a pass cut short by sign-out, sign-in or a settings change
    // says nothing about the server.
    const result = this.status.track("tigerSync", () => this.pass(session, account), (failures): SyncOutcome => {
      if (!failures || !account.isCurrent()) return null;
      // A missing authorization during renewal, transport failure or server outage can also
      // interrupt an existing session. Local conflicts and storage errors are separate.
      if (failures.some(error => error instanceof TigerSyncNotSignedIn || error instanceof TigerSyncTransportError ||
          (error instanceof TigerSyncError && error.status >= 500))) {
        this.status.setBackendError("backend-unavailable");
      } else if (!failures.length) {
        this.status.setBackendError(undefined);
      }
      // Like Mac, an offline try is not a failed one.
      if (!failures.length || net.isOnline()) this.settle(failures.length > 0, scheduled);
      if (!failures.length) return { ok: true };
      return { error: net.isOnline() ? "failed" : "offline", detail: describeSyncError(failures[0]) };
    }).finally(() => {
      this.pending = undefined;
      const requested = this.requested;
      this.requested = undefined;
      if (requested) void this.request(true, requested === "scheduled");
    }).then(() => {});
    this.pending = { controller, result };
    return result;
  }

  /** Runs one pass and returns what failed in it, or `undefined` when the pass did not reach TigerSync. */
  private async pass(session: SchoolSession, account: SyncAccount): Promise<unknown[] | undefined> {
    const failures: unknown[] = [];
    let preferencesError: unknown;
    const applyReport = trackSyncApply(account);
    try {
      const { value: preferences, reenabled } = await this.settings.read(session.studentId, account.isCurrent);
      checkSyncAccount(account);
      await this.resumeBackend(session, account);
      const signedIn = await this.backend.isSignedIn();
      checkSyncAccount(account);
      if (!signedIn) {
        // Like Mac, the sync is skipped without a TigerDuck session, school connection or not, and
        // the registration that found none is what the settings report.
        this.reported = undefined;
        this.status.registrationFailed(undefined, true);
        return undefined;
      }
      // Like Mac, a failed registration is no failed sync.
      const registered = await this.device.ensure(account, preferences.cloud_sync_enabled);
      const value = JSON.stringify(preferences);
      if (this.reported?.session !== session || this.reported.preferences !== value) {
        try {
          await this.client.request(account, (id) => `/devices/${encodeURIComponent(id)}/preferences`, {
            method: "PATCH", body: () => devicePreferences(preferences),
          });
          checkSyncAccount(account);
          this.reported = { session, preferences: value };
          if (registered) this.status.registered();
        } catch (error) {
          // Retry device preferences on a later pass; the apply report classifies this
          // failure like a settings document's.
          checkSyncAccount(account);
          preferencesError = error;
          noteSettingsError(account, error);
          failures.push(error);
          const foundNoSession = error instanceof TigerSyncNotSignedIn;
          this.status.registrationFailed(foundNoSession ? undefined : `register: ${describeSyncError(error)}`, foundNoSession);
        }
      }
      checkSyncAccount(account);
      const pass: SyncPass = {
        session, account, reenabled, applyReport,
        finishChecks: async (checked) => {
          await this.settings.finishChecks(session.studentId, checked, account.isCurrent);
          // The course pass held back ignores during the check. Flush any queued choice now,
          // even if the revision hasn't changed.
          if (account.isCurrent() && checked.includes("sync_assignments")) this.requested ??= "manual";
        },
      };
      const coursesChanged = () => this.windows.broadcast(IPC_CHANNELS.coursesSynced);
      // While the assignment check is pending, only the joint decision may touch course ignores.
      const coursePreferences = reenabled.includes("sync_assignments")
        ? { ...preferences, sync_assignments: false } : preferences;
      const outcomes = await Promise.allSettled([
        this.courses.sync(pass, coursePreferences, coursesChanged),
        syncEnabled(preferences, "sync_assignments")
          ? this.marks.sync(pass, () => this.notifyAssignmentMarks(), this.courses, coursesChanged) : undefined,
        this.scheduleDisplay?.sync(session, account, preferences.cloud_sync_enabled),
        this.penPalsDocument?.sync(session, account, preferences.cloud_sync_enabled),
        // Pen pals read while TigerSync and course sync are both on (#216); its failures stay
        // out of the TigerSync status and the apply report, as Mac keeps them out of its
        // sync result too, so its settled outcome is never read below.
        syncEnabled(preferences, "sync_courses") ? this.penPals?.(pass, preferences) : undefined,
      ]);
      for (const outcome of outcomes.slice(0, 4)) {
        if (outcome.status === "rejected") failures.push(outcome.reason);
      }
      if (account.isCurrent()) {
        // Settle settings from THIS pass's settings-document results (schedule_display at
        // outcomes[2], pen_pals at outcomes[3]), never a stored last outcome a later pass
        // could have overwritten (Mac `afterSettings` waits for this pass's settings):
        // `synced` marks nothing; `deferred` owes a verdict, not a failure; an error is
        // classified by `noteSettingsError`. A settings error still joins the pass's
        // failures for the sync status, but is excluded from the apply classification so
        // it cannot read as `apply`.
        const settingsErrors: unknown[] = [];
        for (const outcome of [outcomes[2], outcomes[3]]) {
          if (outcome.status === "fulfilled" && outcome.value === "deferred") {
            noteSyncSettingsPending(account);
          } else if (outcome.status === "rejected") {
            settingsErrors.push(outcome.reason);
            noteSettingsError(account, outcome.reason);
          }
        }
        const marks = outcomes[1];
        const deferred = !!this.courses.conflict(session) || !!this.marks.conflict(session) ||
          (marks.status === "fulfilled" && marks.value === "deferred");
        // Recovery at the same revision can finish a pass without reading a new answer.
        if (this.owedApplyReport?.session !== session) this.owedApplyReport = undefined;
        if (this.owedApplyReport) {
          applyReport.appliedAnswer = true;
          applyReport.readAnswer ||= this.owedApplyReport.readAnswer;
          if (this.owedApplyReport.rosterUploadPending) applyReport.rosterUpload ??= "pending";
          this.owedApplyReport.rosterUploadPending = applyReport.rosterUpload === "pending";
        }
        const code = decideSyncApplyReport(
          failures.filter((error) => error !== preferencesError && !settingsErrors.includes(error)),
          applyReport, deferred,
        );
        if (code !== undefined) {
          this.owedApplyReport = undefined;
          this.reportApplied(session, account, code);
        } else if (!deferred && applyReport.appliedAnswer &&
            (applyReport.settingsPending || applyReport.rosterUpload === "pending")) {
          this.owedApplyReport = {
            session,
            readAnswer: applyReport.readAnswer,
            rosterUploadPending: applyReport.rosterUpload === "pending",
          };
        }
      }
    } catch (error) {
      // Local school data and pending edits stay usable while TigerSync is unavailable.
      failures.push(error);
    }
    return failures;
  }

  /**
   * TigerSync runs on the TigerDuck session, not on a school connection (#200). A held session
   * carries it; only a missing one takes a Moodle token, and like Mac's `ensureBackendSignedIn`
   * during a password wait, none is fetched here by posting the saved password.
   */
  private async resumeBackend(session: SchoolSession, account: SyncAccount) {
    const moodleToken = await this.school.heldMoodleToken(session);
    checkSyncAccount(account);
    if (!moodleToken) return;
    const error = await this.backend.resume({ studentId: session.studentId, moodleToken }, account.isCurrent);
    checkSyncAccount(account);
    if (error) this.status.setBackendError(error);
  }

  /**
   * Sends one apply report per pass outcome, deduplicated per sign-in and result for
   * ten minutes, like Mac. The result is marked before posting, and a refused report
   * (an old backend without the endpoint, a lost connection, a switched account) is
   * dropped without surfacing or blocking the sync.
   */
  private reportApplied(
    session: SchoolSession, account: SyncAccount, code: SyncApplyFailureCode | null,
  ) {
    const now = Date.now();
    const last = this.lastApplyReport;
    if (last?.session === session && last.code === code && now - last.at < syncApplyRepeatAfterMs) return;
    this.lastApplyReport = { session, code, at: now };
    void this.client.reportApplied(account, code).catch(() => {});
  }
}
