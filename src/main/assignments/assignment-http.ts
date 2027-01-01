import type { AssignmentError } from "../../shared/assignments";
import { isNetworkUnavailable } from "../network-unavailable";
import { isTransientHttpStatus } from "../transient-reads";
import { schoolFetch } from "../school/school-fetch";
import { isRefusedSignIn, moodleOrigin, SchoolRequestError, SchoolSessionExpired } from "../school/school-http";

/** What Moodle answered, where the request got an answer that says more than the kind. */
export interface MoodleAnswer {
  errorcode?: string;
  status?: number;
  /** A 503 with `Retry-After`: the page Moodle shows for every request during an upgrade. */
  underMaintenance?: boolean;
}

export class AssignmentRequestError extends Error {
  constructor(readonly kind: AssignmentError = "unavailable", readonly transient = false, readonly answer?: MoodleAnswer) {
    super(kind);
  }
}

function requestFailure(error: unknown) {
  const unreachable = isNetworkUnavailable(error);
  return new AssignmentRequestError(unreachable ? "unreachable" : "unavailable",
    unreachable && !(error instanceof Error && error.name === "AbortError"));
}

export function assignmentError(error: unknown): AssignmentError {
  if (error instanceof AssignmentRequestError) return error.kind;
  if (error instanceof SchoolSessionExpired) return "session-expired";
  if (isRefusedSignIn(error)) return "sign-in-failed";
  return error instanceof SchoolRequestError && error.kind === "unreachable" ? "unreachable" : "unavailable";
}

/** `assignmentError`, with the school's own words when it refused the password. */
export function moodleFailure(error: unknown) {
  return { error: assignmentError(error), ...(isRefusedSignIn(error) && { reason: error.reason }) };
}

/**
 * Mac's `withRenewingToken` gives an access error one more try with the same token: Moodle answers an
 * expired token with `accessexception` once and deletes it, then answers `invalidtoken`, which renews
 * it. A function the site does not allow fails the same way twice and starts no renewal.
 */
export async function retryingAccessError<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof AssignmentRequestError) || error.answer?.errorcode !== "accessexception") throw error;
    return request();
  }
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AssignmentRequestError();
  return value as Record<string, unknown>;
}

async function jsonRequest(
  url: URL, body: URLSearchParams, testOrigin: string | undefined, signal: AbortSignal | undefined, classifyTransient: boolean,
): Promise<unknown> {
  let response: Response;
  try {
    response = await schoolFetch(url, {
      method: "POST",
      body,
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    }, testOrigin);
  } catch (error) {
    throw requestFailure(error);
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch (error) {
    if (response.ok) throw requestFailure(error);
  }
  // Like Mac, use a Moodle error code before classifying the HTTP status.
  if (typeof value === "object" && value !== null) {
    if ("errorcode" in value && typeof value.errorcode === "string") {
      throw new AssignmentRequestError(value.errorcode === "invalidtoken" ? "session-expired" : "unavailable", false,
        { errorcode: value.errorcode });
    }
    if (response.ok && ("exception" in value || "errorcode" in value)) throw new AssignmentRequestError();
  }
  if (!response.ok) {
    const underMaintenance = response.status === 503 && response.headers.has("retry-after");
    throw new AssignmentRequestError("unavailable",
      classifyTransient && isTransientHttpStatus(response.status) && !underMaintenance,
      { status: response.status, underMaintenance });
  }
  return value;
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
  constructor(
    private readonly token: string,
    private readonly testOrigin: string | undefined,
    private readonly options: { classifyTransient?: boolean } = {},
  ) {}

  async memberPicture(source: unknown) {
    if (typeof source !== "string" || !URL.canParse(source)) return;
    const url = new URL(source);
    if (url.origin !== moodleOrigin || url.username || url.password ||
        !/^\/(?:webservice\/)?pluginfile\.php\/\d+\/user\/icon\//u.test(url.pathname)) return;
    url.pathname = url.pathname.replace(/^\/pluginfile/u, "/webservice/pluginfile");
    url.searchParams.delete("token");
    return retryingAccessError(() => this.readPicture(url));
  }

  private async readPicture(url: URL) {
    const response = await schoolFetch(url, {
      method: "POST", body: new URLSearchParams({ token: this.token }), redirect: "manual", signal: AbortSignal.timeout(15_000),
    }, this.testOrigin);
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    // Moodle says why in place of the picture, which is handled like any other read's error.
    if (mime === "application/json") {
      const errorcode = (await response.json().catch(() => null) as { errorcode?: unknown } | null)?.errorcode;
      if (typeof errorcode === "string") {
        throw new AssignmentRequestError(errorcode === "invalidtoken" ? "session-expired" : "unavailable", false, { errorcode });
      }
      throw new AssignmentRequestError();
    }
    if (!response.ok || !mime || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) {
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) return;
      throw new AssignmentRequestError();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (!response.body) throw new AssignmentRequestError();
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 4 * 1024 * 1024) throw new AssignmentRequestError();
      chunks.push(chunk);
    }
    if (!size) throw new AssignmentRequestError();
    return `data:${mime};base64,${Buffer.concat(chunks).toString("base64")}`;
  }

  async call(operation: MoodleFunction, fields: Record<string, string> = {}, signal?: AbortSignal) {
    const url = new URL("/webservice/rest/server.php", moodleOrigin);
    url.search = new URLSearchParams({ moodlewsrestformat: "json", wsfunction: operation }).toString();
    return retryingAccessError(() => jsonRequest(url, new URLSearchParams({ ...fields, wstoken: this.token }),
      this.testOrigin, signal, this.options.classifyTransient ?? false));
  }
}
