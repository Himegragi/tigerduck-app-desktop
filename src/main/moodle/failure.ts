import type { MoodleFailure } from "../../shared/moodle-failure";
import { AssignmentRequestError } from "../assignments/assignment-http";
import { isNetworkUnavailable } from "../network-unavailable";
import { isRefusedSignIn, SchoolRequestError, SchoolSessionExpired, SchoolSignInErrorPage } from "../school/school-http";
import { namesWrongPassword } from "../school/stored-password-posts";

export class MoodleFailureError extends Error {
  constructor(readonly failure: MoodleFailure) {
    super(failure.kind);
  }
}

/** Mac's `MoodleWebserviceError.from`: the failure a Moodle error code stands for. */
export function moodleCodeFailure(errorcode: string): MoodleFailure {
  switch (errorcode) {
    case "invalidtoken": return { kind: "invalid-token" };
    case "accessexception":
    case "enablewsdescription":
    case "servicenotloaded": return { kind: "webservice-disabled" };
    case "invalidlogin": return { kind: "invalid-credentials" };
    case "sitemaintenance": return { kind: "site-maintenance" };
    default: return { kind: "malformed", detail: errorcode };
  }
}

/** The failure to tell the student, or `undefined` for an error Mac has no counterpart for. */
export function moodleFailureDetail(error: unknown): MoodleFailure | undefined {
  if (error instanceof MoodleFailureError) return error.failure;
  if (error instanceof AssignmentRequestError) {
    if (error.kind === "unreachable") return { kind: "unreachable" };
    if (error.answer?.errorcode) return moodleCodeFailure(error.answer.errorcode);
    if (error.answer?.underMaintenance) return { kind: "site-maintenance" };
    if (error.kind === "session-expired") return { kind: "invalid-token" };
    return error.answer?.status === undefined ? undefined : { kind: "http-status", status: error.answer.status };
  }
  // Every sign-in behind a Moodle page or download is an automatic one. Like Mac's token harvest, only a
  // refusal that calls the password wrong says the school rejected it.
  if (error instanceof SchoolSignInErrorPage) return { kind: "sign-in-not-accepted" };
  if (isRefusedSignIn(error)) {
    return namesWrongPassword(error) ? { kind: "sign-in-rejected", reason: error.reason } : { kind: "sign-in-not-accepted" };
  }
  // Without a saved password there is no sign-in to renew the token with.
  if (error instanceof SchoolSessionExpired) return { kind: "missing-credentials" };
  if (error instanceof SchoolRequestError && error.kind === "unreachable" || isNetworkUnavailable(error))
    return { kind: "unreachable" };
}
