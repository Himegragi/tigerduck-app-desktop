import { CookieJar } from "tough-cookie";
import type { SchoolLoginError } from "../../shared/desktop-api";
import { schoolFetch } from "./school-fetch";
import { hasCredentialFields, readSchoolPage } from "./school-forms";

export const ssoOrigin = "https://ssoam2.ntust.edu.tw";
export const courseSelectionOrigin = "https://courseselection.ntust.edu.tw";
export const moodleOrigin = "https://moodle2.ntust.edu.tw";
export const courseRosterPath = "/ChooseList/D01/D01";
export const scoreRoot = new URL("https://stuinfosys.ntust.edu.tw/StuScoreQueryServ/");
export const scoreDisplay = new URL("StuScoreQuery/DisplayAll", scoreRoot);
const schoolOrigins = new Set([ssoOrigin, courseSelectionOrigin, moodleOrigin, scoreRoot.origin]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const iphoneUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const schoolUserAgent = `${iphoneUserAgent} Version/18.0 Mobile/15E148 Safari/604.1`;
const moodleUserAgent = `${iphoneUserAgent} Mobile/15E148 MoodleMobile 5.1.1 (51100)`;

export class SchoolRequestError extends Error {
  constructor(readonly kind: SchoolLoginError = "school-unavailable") {
    super(kind);
  }
}

export class SchoolSessionExpired extends Error {}

interface SchoolPage {
  url: URL;
  html: string;
}

interface FormPost {
  fields: URLSearchParams;
  loginPage?: URL;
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
  throw new SchoolRequestError();
}

export class SchoolHttp {
  private readonly cookies = new CookieJar();
  private readonly serviceReads = new Map<string, Promise<SchoolPage>>();

  constructor(
    private readonly testOrigin: string | undefined,
    private readonly userAgent = schoolUserAgent,
  ) {}

  async visit(start: URL, form?: FormPost, serviceOrigin?: string): Promise<SchoolPage> {
    let url = start;
    const signal = AbortSignal.timeout(20_000);
    for (let redirects = 0; redirects <= 10; redirects += 1) {
      const response = await this.request(url, signal, form);
      if (!redirectStatuses.has(response.status)) {
        if (serviceOrigin && url.origin !== serviceOrigin) {
          await response.body?.cancel();
          throw new SchoolSessionExpired();
        }
        return this.readPage(url, response);
      }

      const location = response.headers.get("location");
      await response.body?.cancel();
      // Never replay form data on a redirect, including on the same origin.
      if (!location || (form && (response.status === 307 || response.status === 308))) break;
      url = new URL(location, url);
      // A protected service can signal expiry by redirecting to an unlisted portal.
      if (serviceOrigin && url.origin !== serviceOrigin && !schoolOrigins.has(url.origin)) {
        throw new SchoolSessionExpired();
      }
      form = undefined;
    }
    throw new SchoolRequestError();
  }

  async hasSsoSession() {
    const probe = new URL(ssoOrigin);
    const response = await this.request(probe, AbortSignal.timeout(20_000));
    const location = response.headers.get("location");
    await response.body?.cancel();
    const target = location && URL.parse(location, probe);
    return response.status === 302 && target && target.origin === ssoOrigin &&
      target.pathname.toLowerCase() === "/home/index";
  }

  async readCourseRoster() {
    const page = await this.visit(new URL(courseRosterPath, courseSelectionOrigin));
    if (page.url.origin !== courseSelectionOrigin || readSchoolPage(page.html).forms.some(hasCredentialFields)) {
      throw new SchoolSessionExpired();
    }
    return page;
  }

  async readServicePage(url: URL, signIn: () => Promise<void>): Promise<SchoolPage> {
    const read = async () => {
      const page = await this.visit(url, undefined, url.origin);
      if (readSchoolPage(page.html).forms.some((form) => form.id === "loginForm" || hasCredentialFields(form))) {
        throw new SchoolSessionExpired();
      }
      return page;
    };
    // Cookie removal and sign-in modify the same service session for concurrent reads.
    const previous = this.serviceReads.get(url.origin);
    const result = Promise.resolve(previous).catch(() => {}).then(async () => {
      try {
        return await read();
      } catch (error) {
        if (!(error instanceof SchoolSessionExpired)) throw error;
      }
      await this.cookies.store.removeCookies(url.hostname, null);
      await signIn();
      return read();
    });
    this.serviceReads.set(url.origin, result);
    try {
      return await result;
    } finally {
      if (this.serviceReads.get(url.origin) === result) this.serviceReads.delete(url.origin);
    }
  }

  private async request(url: URL, signal: AbortSignal, form?: FormPost) {
    if (!schoolOrigins.has(url.origin) || url.username || url.password) throw new SchoolRequestError();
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

    let response: Response;
    try {
      response = await schoolFetch(url, {
        method: form ? "POST" : "GET",
        headers,
        body: form?.fields,
        redirect: "manual",
        signal,
      }, this.testOrigin);
    } catch {
      throw new SchoolRequestError("unreachable");
    }
    for (const cookie of response.headers.getSetCookie()) {
      await this.cookies.setCookie(cookie, url.href, { ignoreError: true });
    }
    return response;
  }

  private async readPage(url: URL, response: Response): Promise<SchoolPage> {
    let bytes: ArrayBuffer;
    try {
      bytes = await response.arrayBuffer();
    } catch {
      throw new SchoolRequestError("unreachable");
    }
    const contentType = response.headers.get("content-type");
    const html = decodeHtml(bytes, contentType);
    if (contentType?.includes("json")) {
      const error = JSON.parse(html) as { errorcode?: unknown } | null;
      if (error?.errorcode === "invalidlogin") throw new SchoolRequestError("invalid-credentials");
    }
    if (response.status !== 200) throw new SchoolRequestError();
    return { url, html };
  }
}

export function moodleHttp(testOrigin: string | undefined) {
  return new SchoolHttp(testOrigin, moodleUserAgent);
}
