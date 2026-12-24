import { CookieJar, type Cookie } from "tough-cookie";
import type { SchoolLoginError } from "../../shared/desktop-api";
import type { SchoolResponseFailure } from "../../shared/sync-status";
import { isNetworkUnavailable } from "../network-unavailable";
import { isSchoolHost, schoolFetch } from "./school-fetch";
import { hasCredentialFields, readSchoolPage } from "./school-forms";

export const ssoOrigin = "https://ssoam2.ntust.edu.tw";
export const courseSelectionOrigin = "https://courseselection.ntust.edu.tw";
export const moodleOrigin = "https://moodle2.ntust.edu.tw";
export const courseRosterPath = "/ChooseList/D01/D01";
export const scoreRoot = new URL("https://stuinfosys.ntust.edu.tw/StuScoreQueryServ/");
export const scoreDisplay = new URL("StuScoreQuery/DisplayAll", scoreRoot);
export const portalOrigin = "https://i.ntust.edu.tw";
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const iphoneUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const schoolUserAgent = `${iphoneUserAgent} Version/18.0 Mobile/15E148 Safari/604.1`;
const moodleUserAgent = `${iphoneUserAgent} Mobile/15E148 MoodleMobile 5.1.1 (51100)`;

export class SchoolRequestError extends Error {
  constructor(readonly kind: SchoolLoginError = "school-unavailable", options?: ErrorOptions) {
    super(kind, options);
  }
}

export class SchoolOfflineError extends SchoolRequestError {
  constructor() {
    super("unreachable");
  }
}

/** School HTML reads retry connectivity errors. HTTP pages follow each service's read rules. */
export function isTransientSchoolRead(error: unknown) {
  return error instanceof SchoolOfflineError ||
    (error instanceof SchoolRequestError && error.kind === "unreachable" && isNetworkUnavailable(error.cause));
}

/** A school page that answered with an HTTP status other than 200, with the body it sent. */
export class SchoolPageStatusError extends SchoolRequestError {
  constructor(readonly page: SchoolPage) {
    super();
  }
}

/** A school failure with Mac's wording; a rejected password keeps the `invalid-credentials` kind. */
export class SchoolResponseError extends SchoolRequestError {
  constructor(readonly failure: SchoolResponseFailure, readonly reason?: string) {
    super(failure === "sign-in-failed" ? "invalid-credentials" : "school-unavailable");
  }
}

/** An automatic sign-in post answered by the school's error page, with no sign-in form to try again. */
export class SchoolSignInErrorPage extends SchoolResponseError {
  constructor() {
    super("invalid-response");
  }
}

/** The school refused the password, or the app is waiting before posting it again. */
export function isRefusedSignIn(error: unknown): error is SchoolResponseError {
  return error instanceof SchoolResponseError && error.failure === "sign-in-failed";
}

export class SchoolSessionExpired extends Error {}

export class SchoolServiceRetryExpired extends SchoolSessionExpired {}

export function schoolRequestFailure(error: unknown): "session-expired" | "offline" | "failed" {
  if (error instanceof SchoolSessionExpired) return "session-expired";
  if (error instanceof SchoolRequestError && error.kind === "unreachable") return "offline";
  return "failed";
}

export interface SchoolPage {
  url: URL;
  html: string;
}

interface FormPost {
  fields: URLSearchParams;
  loginPage?: URL;
}

interface VisitOptions {
  enterSso?: () => Promise<void>;
  checkSession?: () => void;
}

function decodeHtml(bytes: ArrayBuffer, contentType: string | null) {
  const declared = contentType?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  for (const charset of new Set([declared, "utf-8", "big5"])) {
    if (!charset) continue;
    try {
      return new TextDecoder(charset, { fatal: true }).decode(bytes);
    } catch {
      // Legacy school responses may be Big5 despite an absent or incorrect charset.
    }
  }
  throw new SchoolResponseError("invalid-response");
}

/** A school host without user info in the address, which no school link carries. */
export function isSchoolAddress(url: URL) {
  return isSchoolHost(url) && !url.username && !url.password;
}

export class SchoolHttp {
  private readonly cookies = new CookieJar();
  // The in-memory store keeps the accepted Cookie object, including when another
  // origin replaces a cookie with the same domain, path and name.
  private readonly cookieOrigins = new WeakMap<Cookie, string>();
  private readonly serviceReads = new Map<string, Promise<unknown>>();
  private ssoAccess = Promise.resolve();

  constructor(
    private readonly testOrigin: string | undefined,
    private readonly userAgent = schoolUserAgent,
    /** Aborts whatever these requests are still waiting for, once the account signs out. */
    private readonly departed?: AbortSignal,
  ) {}

  async visit(start: URL, form?: FormPost, { enterSso, checkSession }: VisitOptions = {}): Promise<SchoolPage> {
    let url = start;
    const timeout = 20_000;
    const deadline = performance.now() + timeout;
    let signal = AbortSignal.timeout(timeout);
    let crossedServiceOrigin = false;
    for (let redirects = 0; redirects <= 10; redirects += 1) {
      const response = await this.request(url, signal, form, checkSession);
      if (!redirectStatuses.has(response.status)) {
        if (enterSso && url.origin !== start.origin && (url.origin !== ssoOrigin || response.status !== 200)) {
          await response.body?.cancel();
          throw new SchoolSessionExpired();
        }
        return this.readPage(url, response);
      }

      const location = response.headers.get("location");
      await response.body?.cancel();
      // Never replay form data on a redirect, including on the same origin. Like Mac, a 307 or 308
      // answer to a form post is an invalid response.
      if (form && (response.status === 307 || response.status === 308)) throw new SchoolResponseError("invalid-response");
      if (!location) throw new SchoolRequestError();
      url = new URL(location, url);
      // Like Mac's CredentialPost, a form post stops at a redirect off https: an invalid response.
      if (form && url.protocol !== "https:") throw new SchoolResponseError("invalid-response");
      if (enterSso && url.origin !== start.origin) {
        if (!isSchoolAddress(url)) throw new SchoolSessionExpired();
        if (!crossedServiceOrigin) {
          // Preserve the remaining navigation budget while the first SSO acquisition waits.
          const remaining = Math.floor(deadline - performance.now());
          await enterSso();
          crossedServiceOrigin = true;
          signal = remaining > 0 ? AbortSignal.timeout(remaining) : AbortSignal.abort();
        }
      }
      form = undefined;
    }
    if (crossedServiceOrigin) throw new SchoolSessionExpired();
    throw new SchoolRequestError();
  }

  async hasSsoSession(checkSession?: () => void) {
    const probe = new URL(ssoOrigin);
    const response = await this.request(probe, AbortSignal.timeout(20_000), undefined, checkSession);
    const location = response.headers.get("location");
    await response.body?.cancel();
    const target = location && URL.parse(location, probe);
    return response.status === 302 && target && target.origin === ssoOrigin &&
      target.pathname.toLowerCase() === "/home/index";
  }

  async readCourseRoster(checkSession: () => void) {
    return this.withSsoAccess(async (enterSso) => {
      const page = await this.visit(new URL(courseRosterPath, courseSelectionOrigin), undefined, { enterSso, checkSession });
      if (page.url.origin !== courseSelectionOrigin || readSchoolPage(page.html).forms.some(hasCredentialFields)) {
        throw new SchoolSessionExpired();
      }
      return page;
    });
  }

  async readServicePage<T>(url: URL, { signIn, checkSession, read, readAnyStatus = false }: {
    signIn: (landing?: SchoolPage) => Promise<void>;
    checkSession: () => void;
    read: (page: SchoolPage, retried: boolean) => T | undefined;
    /** Like Mac's score read, pass a service page to `read` whatever its HTTP status. */
    readAnyStatus?: boolean;
  }): Promise<T> {
    // A service read must not overlap another read resetting that service's cookies.
    const previous = this.serviceReads.get(url.origin);
    const result = Promise.resolve(previous).catch(() => {}).then(() => this.withSsoAccess(async (enterSso) => {
      let landing: SchoolPage | undefined;
      const readOnce = async (retried: boolean) => {
        landing = await this.visit(url, undefined, { enterSso, checkSession }).catch((error: unknown) => {
          if (readAnyStatus && error instanceof SchoolPageStatusError && error.page.url.origin === url.origin) {
            return error.page;
          }
          throw error;
        });
        const data = landing.url.origin === url.origin ? read(landing, retried) : undefined;
        if (data === undefined) throw new SchoolSessionExpired();
        return data;
      };
      try {
        return await readOnce(false);
      } catch (error) {
        if (!(error instanceof SchoolSessionExpired)) throw error;
        checkSession();
      }
      await enterSso();
      checkSession();
      await this.clearServiceCookies(url);
      await signIn(landing);
      try {
        return await readOnce(true);
      } catch (error) {
        if (error instanceof SchoolSessionExpired) throw new SchoolServiceRetryExpired();
        throw error;
      }
    }));
    this.serviceReads.set(url.origin, result);
    try {
      return await result;
    } finally {
      if (this.serviceReads.get(url.origin) === result) this.serviceReads.delete(url.origin);
    }
  }

  private async withSsoAccess<T>(read: (enterSso: () => Promise<void>) => Promise<T>): Promise<T> {
    let release: (() => void) | undefined;
    try {
      return await read(async () => {
        if (release) return;
        // Redirects through SSO can rotate the cookies used by a sign-in in flight.
        const previous = this.ssoAccess;
        const next = Promise.withResolvers<void>();
        this.ssoAccess = next.promise;
        release = next.resolve;
        await previous;
      });
    } finally {
      release?.();
    }
  }

  private async clearServiceCookies(url: URL) {
    const cookies = this.cookies.getCookiesSync(url.href, { allPaths: true });
    await Promise.all(cookies
      .filter((cookie) => this.cookieOrigins.get(cookie) === url.origin)
      .map(({ domain, path, key }) => this.cookies.store.removeCookie(domain, path, key)));
  }

  async clearSsoCookies() {
    const sso = new URL(ssoOrigin);
    const cookies = this.cookies.getCookiesSync(sso.href, { allPaths: true });
    // Match the Mac reset scope and preserve cookies shared with other school hosts.
    await Promise.all(cookies
      .filter((cookie) => cookie.domain === sso.hostname)
      .map(({ domain, path, key }) => this.cookies.store.removeCookie(domain, path, key)));
  }

  private async request(url: URL, signal: AbortSignal, form?: FormPost, checkSession?: () => void) {
    if (!isSchoolAddress(url)) throw new SchoolRequestError();
    if (form?.loginPage && (url.origin !== ssoOrigin || form.loginPage.origin !== ssoOrigin)) {
      throw new SchoolRequestError();
    }

    // Redirect and cookie rules operate on logical school origins, including Secure and
    // domain attributes, even when a test build sends the request to a fake server.
    const headers = new Headers({
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
      "user-agent": this.userAgent,
    });
    const cookie = await this.cookies.getCookieString(url.href);
    if (cookie) headers.set("cookie", cookie);
    if (form?.loginPage) {
      headers.set("origin", ssoOrigin);
      headers.set("referer", form.loginPage.href);
    }

    checkSession?.();
    let response: Response;
    try {
      response = await schoolFetch(url, {
        method: form ? "POST" : "GET",
        headers,
        body: form?.fields,
        redirect: "manual",
        signal: this.departed ? AbortSignal.any([signal, this.departed]) : signal,
      }, this.testOrigin);
    } catch (cause) {
      this.departed?.throwIfAborted();
      throw new SchoolRequestError("unreachable", { cause });
    }
    for (const header of response.headers.getSetCookie()) {
      const cookie = this.cookies.setCookieSync(header, url.href, { ignoreError: true });
      if (cookie) this.cookieOrigins.set(cookie, url.origin);
    }
    return response;
  }

  private async readPage(url: URL, response: Response): Promise<SchoolPage> {
    let bytes: ArrayBuffer;
    try {
      bytes = await response.arrayBuffer();
    } catch (cause) {
      throw new SchoolRequestError("unreachable", { cause });
    }
    const contentType = response.headers.get("content-type");
    const html = decodeHtml(bytes, contentType);
    if (contentType?.includes("json")) {
      const error = JSON.parse(html) as { errorcode?: unknown } | null;
      if (error?.errorcode === "invalidlogin") throw new SchoolRequestError("invalid-credentials");
    }
    if (response.status !== 200) throw new SchoolPageStatusError({ url, html });
    return { url, html };
  }
}

export function moodleHttp(testOrigin: string | undefined, departed?: AbortSignal) {
  return new SchoolHttp(testOrigin, moodleUserAgent, departed);
}
