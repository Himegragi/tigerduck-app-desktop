import type { AssignmentError } from "../../shared/assignments";
import { isNetworkUnavailable } from "../network-unavailable";
import { schoolFetch } from "../school/school-fetch";
import { moodleOrigin, SchoolRequestError, SchoolSessionExpired } from "../school/school-http";

export class AssignmentRequestError extends Error {
  constructor(readonly kind: AssignmentError = "unavailable") {
    super(kind);
  }
}

export function assignmentError(error: unknown): AssignmentError {
  if (error instanceof AssignmentRequestError) return error.kind;
  if (error instanceof SchoolSessionExpired) return "session-expired";
  return error instanceof SchoolRequestError && error.kind === "unreachable" ? "unreachable" : "unavailable";
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AssignmentRequestError();
  return value as Record<string, unknown>;
}

async function jsonRequest(url: URL, body: URLSearchParams, testOrigin: string | undefined): Promise<unknown> {
  let response: Response;
  try {
    response = await schoolFetch(url, {
      method: "POST",
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    }, testOrigin);
  } catch (error) {
    throw new AssignmentRequestError(isNetworkUnavailable(error) ? "unreachable" : "unavailable");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new AssignmentRequestError();
  }
  try {
    return await response.json();
  } catch (error) {
    throw new AssignmentRequestError(isNetworkUnavailable(error) ? "unreachable" : "unavailable");
  }
}

type MoodleFunction = "core_course_get_contents" |
  "core_webservice_get_site_info" |
  "core_enrol_get_users_courses" |
  "mod_assign_get_assignments" |
  "mod_assign_get_submission_status" |
  "core_course_get_courses_by_field" |
  "mod_forum_get_forums_by_courses" |
  "mod_forum_get_forum_discussions" |
  "mod_forum_get_discussion_posts" |
  "mod_forum_view_forum_discussion" |
  "gradereport_user_get_grade_items" |
  "core_enrol_get_enrolled_users";

export class AssignmentMoodleClient {
  constructor(private readonly token: string, private readonly testOrigin: string | undefined) {}

  async call(operation: MoodleFunction, fields: Record<string, string> = {}) {
    const url = new URL("/webservice/rest/server.php", moodleOrigin);
    url.search = new URLSearchParams({ moodlewsrestformat: "json", wsfunction: operation }).toString();
    const value = await jsonRequest(url, new URLSearchParams({ ...fields, wstoken: this.token }), this.testOrigin);
    if (typeof value === "object" && value !== null && ("exception" in value || "errorcode" in value)) {
      throw new AssignmentRequestError(
        "errorcode" in value && value.errorcode === "invalidtoken" ? "session-expired" : "unavailable",
      );
    }
    return value;
  }
}
