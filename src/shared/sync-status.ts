// The sync status the main window's status dot shows, like the Mac app's ServerStatusTracker plus the
// session's loading state: one entry per server the app syncs with, and whether anything is refreshing.

/** The servers the Mac app's dot lists that the desktop app syncs with (no grade system yet). */
export const syncServices = ["moodle", "courseSelection", "tigerSync"] as const;
export type SyncService = (typeof syncServices)[number];

export type SyncError = "offline" | "session-expired" | "failed";

export interface ServiceSyncStatus {
  /** The outcome of the last finished sync with this server; `unknown` until one finishes. */
  state: "unknown" | "ok" | "failed";
  /** A sync with this server is running now. */
  syncing: boolean;
  /** When this server last synced successfully (ISO 8601), or null if it has not yet. */
  lastSyncedAt: string | null;
  /** Why the last sync failed, or null after a success. */
  error: SyncError | null;
}

export interface SyncStatus {
  /** Some refresh is running, including ones no server entry covers, such as the school calendar. */
  syncing: boolean;
  /**
   * A server's last sync, or the last school calendar refresh, found no network: the Mac app's
   * network-unavailable loading error.
   */
  offline: boolean;
  services: Record<SyncService, ServiceSyncStatus>;
}
