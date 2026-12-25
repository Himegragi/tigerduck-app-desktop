/** Why a Moodle request failed, for the errors Mac tells apart. */
export type MoodleFailure =
  | { kind: "unreachable" | "invalid-token" | "webservice-disabled" | "site-maintenance" | "invalid-credentials" | "missing-credentials" }
  | { kind: "sign-in-rejected"; reason?: string }
  /** The school answered the saved password with a page that says no more than that it failed. */
  | { kind: "sign-in-not-accepted" }
  | { kind: "http-status"; status: number }
  | { kind: "malformed"; detail: string }
  /** This computer's own trouble with a course file: saving it, or having the system open it. */
  | { kind: "download-not-saved" | "file-not-opened" };
