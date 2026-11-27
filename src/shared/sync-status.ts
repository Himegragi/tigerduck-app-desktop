/** The services the app syncs with. Later status views add a service here and report into it. */
export const syncServices = ["tigerSync"] as const;
export type SyncService = typeof syncServices[number];

/** Mac's ServerStatus: nothing known yet, or the result of the last sync. */
export type SyncServiceState = "unknown" | "ok" | "failed";

export interface SyncServiceStatus {
  state: SyncServiceState;
  /** When the last sync with the service succeeded (ISO 8601). */
  lastSyncedAt?: string;
  /** The last failure's diagnostic text while `state` is "failed". */
  error?: string;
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
  services: Record<SyncService, SyncServiceStatus>;
  device: TigerSyncDeviceStatus;
}
