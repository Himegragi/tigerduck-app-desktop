/** The TigerDuck backend the app talks to, written like the Mac app: a base URL ending in the API version. */
export interface BackendEndpointState {
  /** The base URL in use: the saved one, else the default. */
  effective: string;
  /** The base URL the student saved, if it still passes the rules. */
  saved: string | null;
}

/** Why an endpoint was not saved, in the order the Mac app checks (DebugEndpointStore.check). */
export type BackendEndpointRejection = "malformed" | "insecure" | "not-backend" | "save-failed";

export type BackendEndpointSaveResult =
  | { ok: true; endpoint: BackendEndpointState; /** https:// was switched to http:// for a private host. */ rewritten: boolean }
  | { ok: false; error: BackendEndpointRejection }
  | { ok: false; error: "unreachable"; detail: string };
