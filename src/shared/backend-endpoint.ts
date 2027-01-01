/** The TigerDuck backend the app talks to, written like the Mac app: a base URL ending in the API version. */
export interface BackendEndpointState {
  /** The base URL in use: the saved one, else the default. */
  effective: string;
  /** The base URL the student saved, if it still passes the rules. */
  saved: string | null;
  /** The saved value that no longer passes the rules, so the default is in use instead. */
  rejected: string | null;
}

/** Why an endpoint was not saved, in the order the Mac app checks (DebugEndpointStore.check). */
export type BackendEndpointRejection = "malformed" | "insecure" | "not-backend" | "save-failed";

/** What moving to another backend would do to the signed-in account (Mac's EndpointChangeSignOut.notes). */
export type BackendEndpointChangeNote = "unsynced-data-deleted" | "synced-data-stays";

export type BackendEndpointSaveResult =
  | { ok: true; endpoint: BackendEndpointState; outcome: "saved" | "saved-rewritten" | "reset" }
  /** Another backend: nothing changed yet, the student must confirm first. */
  | { ok: "confirm"; notes: BackendEndpointChangeNote[] }
  | { ok: false; error: BackendEndpointRejection }
  | { ok: false; error: "unreachable"; detail: string };
