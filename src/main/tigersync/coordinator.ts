import { net } from "electron";
import { IPC_CHANNELS } from "../../shared/desktop-api";
import { syncEnabled } from "../../shared/tigersync";
import type { BackendSession } from "../backend-session";
import type { DesktopWindows } from "../desktop-windows";
import type { SchoolLogin, SchoolSession } from "../school/school-login";
import type { SyncOutcome, SyncStatusSource } from "../sync-status";
import type { AssignmentMarkSync } from "./assignment-marks";
import type { TigerSyncPreferences } from "../../shared/tigersync";
import {
  checkSyncAccount, describeSyncError, TigerSyncNotSignedIn, type SyncAccount, type TigerSyncClient,
} from "./client";
import type { CourseSync } from "./courses";
import type { TigerSyncSettings } from "./settings";
import type { SyncPass } from "./sync-pass";

export class TigerSyncCoordinator {
  private pending?: { controller: AbortController; result: Promise<void> };
  private requested = false;
  private reported?: { session: SchoolSession; preferences: string };
  private stopped = false;

  constructor(
    private readonly windows: DesktopWindows,
    private readonly school: SchoolLogin,
    private readonly backend: BackendSession,
    private readonly client: TigerSyncClient,
    private readonly settings: TigerSyncSettings,
    private readonly courses: CourseSync,
    private readonly marks: AssignmentMarkSync,
    private readonly status: SyncStatusSource,
    private readonly isPaused: () => boolean,
    /** Read-only pen pal passes (#216); runs inside this pass's coalescing, never beside it. */
    private readonly penPals?: (pass: SyncPass, preferences: TigerSyncPreferences) => Promise<void>,
  ) {
    const timer = setInterval(() => void this.request(false), 60_000);
    timer.unref();
    windows.onAllClosed(() => {
      this.stopped = true;
      clearInterval(timer);
      this.clear();
    });
  }

  cancel() {
    this.pending?.controller.abort();
    this.requested = false;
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
  }

  notifyAssignmentMarks() {
    this.windows.broadcast(IPC_CHANNELS.assignmentMarksSynced);
  }

  async request(followUpIfBusy = true) {
    if (this.isPaused() || this.stopped) return;
    if (this.pending) {
      if (followUpIfBusy || this.pending.controller.signal.aborted) {
        this.requested = true;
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
      if (!failures.length) return { ok: true };
      return { error: net.isOnline() ? "failed" : "offline", detail: describeSyncError(failures[0]) };
    }).finally(() => {
      this.pending = undefined;
      if (this.requested) {
        this.requested = false;
        void this.request();
      }
    }).then(() => {});
    this.pending = { controller, result };
    return result;
  }

  /** Runs one pass and returns what failed in it, or `undefined` when the pass did not reach TigerSync. */
  private async pass(session: SchoolSession, account: SyncAccount): Promise<unknown[] | undefined> {
    const failures: unknown[] = [];
    try {
      const { value: preferences, reenabled } = await this.settings.read(session.studentId, account.isCurrent);
      checkSyncAccount(account);
      const connection = session.connection;
      if (!connection) return undefined;
      await this.backend.resume({ studentId: session.studentId, moodleToken: connection.moodleToken }, account.isCurrent);
      checkSyncAccount(account);
      const value = JSON.stringify(preferences);
      if (this.reported?.session !== session || this.reported.preferences !== value) {
        try {
          await this.client.request(account, (id) => `/devices/${encodeURIComponent(id)}/preferences`, {
            method: "PATCH", body: () => preferences,
          });
          checkSyncAccount(account);
          this.reported = { session, preferences: value };
          this.status.registered();
        } catch (error) {
          // Retry device preferences on a later pass.
          checkSyncAccount(account);
          failures.push(error);
          const foundNoSession = error instanceof TigerSyncNotSignedIn;
          this.status.registrationFailed(foundNoSession ? undefined : `register: ${describeSyncError(error)}`, foundNoSession);
        }
      }
      checkSyncAccount(account);
      const pass: SyncPass = {
        session, account, reenabled,
        finishChecks: (checked) => this.settings.finishChecks(session.studentId, checked, account.isCurrent),
      };
      const outcomes = await Promise.allSettled([
        this.courses.sync(pass, preferences, () => this.windows.broadcast(IPC_CHANNELS.coursesSynced)),
        syncEnabled(preferences, "sync_assignments") ? this.marks.sync(pass, () => this.notifyAssignmentMarks()) : undefined,
        // Pen pals read while TigerSync and course sync are both on (#216); its failures stay
        // out of the TigerSync status, as Mac keeps them out of its sync result too.
        syncEnabled(preferences, "sync_courses") ? this.penPals?.(pass, preferences) : undefined,
      ]);
      for (const outcome of outcomes) if (outcome.status === "rejected") failures.push(outcome.reason);
    } catch (error) {
      // Local school data and pending edits stay usable while TigerSync is unavailable.
      failures.push(error);
    }
    return failures;
  }
}
