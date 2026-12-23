/** Why a Moodle request failed, for the errors Mac tells apart. */
export type MoodleFailure =
  | { kind: "unreachable" | "invalid-token" | "webservice-disabled" | "site-maintenance" | "invalid-credentials" | "missing-credentials" }
  | { kind: "sign-in-rejected"; reason?: string }
  | { kind: "http-status"; status: number }
  | { kind: "malformed"; detail: string }
  /** The error's own description, as the system words it. */
  | { kind: "local"; message: string };
