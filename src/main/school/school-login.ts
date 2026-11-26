import type { SchoolLoginResult } from "../../shared/desktop-api";
import { hasCredentialFields, isOidcBridge, isServiceBridge, readSchoolPage } from "./school-forms";
import { courseSelectionOrigin, moodleHttp, moodleOrigin, SchoolHttp, SchoolRequestError, ssoOrigin } from "./school-http";

interface Credentials {
  studentId: string;
  password: string;
}

interface MoodleToken {
  signature: string;
  wstoken: string;
  privateToken?: string;
}

interface SchoolSession {
  studentId: string;
  courseSelection: SchoolHttp;
  moodleToken: MoodleToken;
}

function credentialFields(fields: URLSearchParams, { studentId, password }: Credentials) {
  if (!fields.get("__RequestVerificationToken")) throw new SchoolRequestError();
  fields.set("Username", studentId);
  fields.set("Password", password);
  if (!fields.has("captcha")) fields.set("captcha", "");
  return fields;
}

async function signInToCourseSelection(http: SchoolHttp, credentials: Credentials) {
  let page = await http.visit(new URL(courseSelectionOrigin));
  let posted = false;
  for (let step = 0; step < 6; step += 1) {
    const { forms, hasLoginError } = readSchoolPage(page.html);
    if (posted && page.url.origin === ssoOrigin && hasLoginError &&
        page.url.pathname.toLowerCase() === "/account/login") {
      throw new SchoolRequestError("invalid-credentials");
    }
    const login = forms.find((form) => form.id === "loginForm") ?? forms.find(hasCredentialFields);
    if (login && page.url.origin === ssoOrigin) {
      if (posted) throw new SchoolRequestError("invalid-credentials");
      page = await http.visit(new URL(login.action || page.url, page.url), {
        fields: credentialFields(login.fields, credentials),
        loginPage: page.url,
      });
      posted = true;
      continue;
    }

    const bridge = forms.find(isServiceBridge);
    if (bridge?.action) {
      const action = new URL(bridge.action, page.url);
      if (![ssoOrigin, courseSelectionOrigin].includes(action.origin)) throw new SchoolRequestError();
      page = await http.visit(action, { fields: bridge.fields });
      continue;
    }
    if (posted && await http.hasSsoSession()) return;
    break;
  }
  throw new SchoolRequestError();
}

function decodeMoodleToken(encoded: string): MoodleToken {
  const standard = encoded.replaceAll("-", "+").replaceAll("_", "/");
  const decoded = Buffer.from(standard, "base64");
  const padded = decoded.toString("base64");
  if (standard !== padded && standard !== padded.replace(/=+$/, "")) {
    throw new SchoolRequestError();
  }
  const parts = decoded.toString("latin1").split(":::");
  const [signature, wstoken, privateToken] = parts;
  if (parts.length !== 3 || !signature || !wstoken) throw new SchoolRequestError();
  return { signature, wstoken, privateToken: privateToken || undefined };
}

async function obtainMoodleToken(http: SchoolHttp, credentials: Credentials): Promise<MoodleToken> {
  const launch = new URL("/admin/tool/mobile/launch.php", moodleOrigin);
  launch.search = new URLSearchParams({
    service: "moodle_mobile_app",
    passport: String(Math.floor(Math.random() * 1000)),
    urlscheme: "moodlemobile",
  }).toString();
  let page = await http.visit(launch);
  let posted = false;
  for (let step = 0; step < 6; step += 1) {
    if (page.url.origin === moodleOrigin) {
      const encoded = page.html.match(/["']moodlemobile:\/\/token=([A-Za-z0-9+/_-]+={0,2})["']/)?.[1];
      if (encoded) return decodeMoodleToken(encoded);
    }

    const { forms, hasLoginError } = readSchoolPage(page.html);
    const bridge = forms.find(isOidcBridge);
    if (bridge?.action) {
      const action = new URL(bridge.action, page.url);
      if (action.origin !== moodleOrigin ||
          (action.pathname !== "/auth/oidc" && !action.pathname.startsWith("/auth/oidc/")) ||
          bridge.fields.has("Username") || bridge.fields.has("Password")) {
        throw new SchoolRequestError();
      }
      page = await http.visit(action, { fields: bridge.fields });
      continue;
    }

    const login = forms.find(hasCredentialFields);
    if (posted && page.url.origin === ssoOrigin &&
        (login || (hasLoginError && page.url.pathname.toLowerCase() === "/account/login"))) {
      throw new SchoolRequestError("invalid-credentials");
    }
    if (login && page.url.origin === ssoOrigin) {
      const fields = new URLSearchParams();
      for (const name of ["__RequestVerificationToken", "ClientId", "ReturnUrl", "Uri"]) {
        fields.set(name, login.fields.get(name) ?? "");
      }
      for (const name of ["cf-turnstile-response", "h-captcha-response", "g-recaptcha-response"]) {
        fields.set(name, "");
      }
      page = await http.visit(new URL(login.action || page.url, page.url), {
        fields: credentialFields(fields, credentials),
        loginPage: page.url,
      });
      posted = true;
      continue;
    }
    break;
  }
  throw new SchoolRequestError();
}

export class SchoolLogin {
  private session: SchoolSession | undefined;
  private pending = false;
  private sessionGeneration = 0;

  constructor(private readonly testOrigin?: string) {}

  getSession(): SchoolSession | undefined {
    return this.session;
  }

  clearSession(): void {
    this.sessionGeneration += 1;
    this.session = undefined;
  }

  async signIn(credentials: Credentials): Promise<SchoolLoginResult> {
    if (this.pending) return { ok: false, error: "school-unavailable" };
    this.pending = true;
    const generation = this.sessionGeneration;
    try {
      const studentId = credentials.studentId.trim().toUpperCase();
      const normalized = { studentId, password: credentials.password };
      const courseSelection = new SchoolHttp(this.testOrigin);
      await signInToCourseSelection(courseSelection, normalized);
      const moodleToken = await obtainMoodleToken(moodleHttp(this.testOrigin), normalized);
      if (generation !== this.sessionGeneration) return { ok: false, error: "school-unavailable" };
      this.session = { studentId, courseSelection, moodleToken };
      return { ok: true, studentId };
    } catch (error) {
      return { ok: false, error: error instanceof SchoolRequestError ? error.kind : "school-unavailable" };
    } finally {
      this.pending = false;
    }
  }
}
