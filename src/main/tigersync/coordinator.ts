import { net } from "electron";
import { IPC_CHANNELS } from "../../shared/desktop-api";
import { syncEnabled } from "../../shared/tigersync";
import type { BackendSession } from "../backend-session";
import type { DesktopWindows } from "../desktop-windows";
import type { SchoolLogin, SchoolSession } from "../school/school-login";
import type { SyncOutcome, SyncStatusSource } from "../sync-status";
import type { AssignmentMarkSync } from "./assignment-marks";
import { checkSyncAccount, type SyncAccount, type TigerSyncClient } from "./client";
import type { CourseSync } from "./courses";
import type { TigerSyncSettings } from "./settings";
import type { SyncPass } from "./sync-pass";

export class TigerSyncCoordinator {
  private pending?: AbortController;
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
  ) {
    const timer = setInterval(() => void this.request(), 60_000);
    timer.unref();
    windows.onAllClosed(() => {
      this.stopped = true;
      clearInterval(timer);
      this.clear();
    });
  }

  cancel() {
    this.pending?.abort();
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

  async request() {
    if (this.isPaused() || this.stopped) return;
    if (this.pending) {
      this.requested = true;
      return;
    }
    const session = this.school.getSession();
    if (!session || !net.isOnline()) return;

    const controller = new AbortController();
    this.pending = controller;
    // A pass that reaches the server counts as synced, like the Mac app's sync result; one cancelled
    // by sign-out or a settings change reports nothing.
    let outcome: SyncOutcome = null;
    await this.status.track("tigerSync", () => this.pass(session, controller, (reached) => { outcome = reached; }), () => outcome);
  }

  private async pass(session: SchoolSession, controller: AbortController, report: (outcome: SyncOutcome) => void) {
    const account: SyncAccount = {
      studentId: session.studentId,
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted && this.school.getSession() === session,
    };
    try {
      const { value: preferences, reenabled } = await this.settings.read(session.studentId, account.isCurrent);
      checkSyncAccount(account);
      const connection = session.connection;
      if (!connection) return;
      try {
        await this.backend.resume({ studentId: session.studentId, moodleToken: connection.moodleToken }, account.isCurrent);
      } catch (error) {
        if (account.isCurrent()) report({ error: net.isOnline() ? "failed" : "offline" });
        throw error;
      }
      checkSyncAccount(account);
      report({ ok: true });
      const value = JSON.stringify(preferences);
      if (this.reported?.session !== session || this.reported.preferences !== value) {
        try {
          await this.client.request(account, (id) => `/devices/${encodeURIComponent(id)}/preferences`, {
            method: "PATCH", body: () => preferences,
          });
          checkSyncAccount(account);
          this.reported = { session, preferences: value };
        } catch {
          // Retry device preferences on a later pass.
        }
      }
      checkSyncAccount(account);
      const pass: SyncPass = {
        session, account, reenabled,
        finishChecks: (checked) => this.settings.finishChecks(session.studentId, checked, account.isCurrent),
      };
      await Promise.allSettled([
        this.courses.sync(pass, preferences, () => this.windows.broadcast(IPC_CHANNELS.coursesSynced)),
        syncEnabled(preferences, "sync_assignments") ? this.marks.sync(pass, () => this.notifyAssignmentMarks()) : undefined,
      ]);
    } catch {
      // Local school data and pending edits stay usable while TigerSync is unavailable.
    } finally {
      this.pending = undefined;
      if (this.requested) {
        this.requested = false;
        void this.request();
      }
    }
  }
}
