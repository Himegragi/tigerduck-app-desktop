import type { BackendSignInError } from "./desktop-api";

// The one sync status the main process keeps for this launch, like the Mac app's ServerStatusTracker
// plus the session's loading state and the push registration snapshot. The status dot reads the
// servers and whether anything is refreshing; the TigerSync tab reads the TigerSync device.

/** The servers the Mac app's dot lists that the desktop app syncs with. */
export const syncServices = ["moodle", "courseSelection", "scoreSystem", "tigerSync"] as const;
export type SyncService = (typeof syncServices)[number];

/**
 * A school failure Mac names for the student: its SSOLoginError, invalid-response and
 * redirectedToSSO errors. Mac shows each as text, with no sign-in button.
 */
export type SchoolResponseFailure = "sign-in-form-not-found" | "sign-in-failed" | "invalid-response" | "redirected-to-sso";

export type SyncError = "offline" | "session-expired" | "parse-failed" | "failed" | SchoolResponseFailure;

/** Mac's ServerStatus: nothing known yet, or the result of the last finished sync. */
export type SyncServiceState = "unknown" | "ok" | "failed";

export interface ServiceSyncStatus {
  /** The outcome of the last finished sync with this server; `unknown` until one finishes. */
  state: SyncServiceState;
  /** A sync with this server is running now. */
  syncing: boolean;
  /** When this server last synced successfully (ISO 8601); absent if it has not yet. */
  lastSyncedAt?: string;
  /** Why the last sync failed, while `state` is "failed". */
  error?: SyncError;
  /** The last failure's diagnostic text, where the sync gives one (TigerSync and a rejected score sign-in do). */
  detail?: string;
}

/** The snapshot Mac's TigerSync tab shows: this device's registration with TigerSync. */
export interface TigerSyncDeviceStatus {
  /** The TigerSync server accepted this device during this sign-in. */
  registered: boolean;
  /** The diagnostic text of the last failed registration. */
  error?: string;
  /** The last registration found no TigerDuck session for the signed-in student. */
  signInFailed: boolean;
  /** TigerSync is on, yet no TigerDuck session could be made for the signed-in student. */
  asksToSignInAgain: boolean;
  /** This installation's client device ID, as the TigerSync server knows it. */
  deviceId: string;
}

export interface SyncStatus {
  /** A TigerDuck outage can outlive the login screen until a background retry succeeds. */
  backendError?: BackendSignInError;
  /** Some refresh is running, including ones no server entry covers, such as the school calendar. */
  syncing: boolean;
  /** A manual refresh can end a transient read wait. */
  retryWaiting: boolean;
  /**
   * A server's last sync, or the last school calendar refresh, found no network: the Mac app's
   * network-unavailable loading error.
   */
  offline: boolean;
  services: Record<SyncService, ServiceSyncStatus>;
  device: TigerSyncDeviceStatus;
}
