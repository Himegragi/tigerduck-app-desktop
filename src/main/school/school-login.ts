import { join } from "node:path";
import type { SchoolLoginResult } from "../../shared/desktop-api";
import type { InformationSystemLanguage } from "../../shared/information-system";
import { LocalCache } from "../local-cache";
import { SecureStore } from "../secure-store";
import type { TransientReads } from "../transient-reads";
import { informationSystemPage, parseInformationSystem, PortalServiceNotSignedIn } from "./information-system";
import { findLoginForm, hasCredentialFields, isOidcBridge, isServiceBridge, loginErrorMessage, readSchoolPage } from "./school-forms";
import { courseSelectionOrigin, isSchoolAddress, isTransientSchoolRead, moodleHttp, moodleOrigin, portalOrigin, SchoolHttp, SchoolPageStatusError, type SchoolPage, SchoolRequestError, SchoolResponseError, SchoolSignInErrorPage, SchoolServiceRetryExpired, SchoolSessionExpired, scoreRoot, scoreDisplay, ssoOrigin } from "./school-http";
import { type PasswordPosting, StoredPasswordPosts } from "./stored-password-posts";
import { parseScoreHistory } from "./transcript";

interface Credentials {
  studentId: string;
  password: string;
}

function isCredentials(value: unknown): value is Credentials {
  if (typeof value !== "object" || value === null) return false;
  const { studentId, password } = value as Partial<Credentials>;
  return typeof studentId === "string" && !!studentId.trim() && studentId.length <= 128 &&
    typeof password === "string" && !!password && password.length <= 4096;
}

interface MoodleToken {
  signature: string;
  wstoken: string;
  privateToken?: string;
}

interface SavedMoodleToken {
  studentId: string;
  token: MoodleToken;
}

const moodleRenewalPause = 5 * 60_000;

function isSavedMoodleToken(value: unknown): value is SavedMoodleToken {
  if (typeof value !== "object" || value === null) return false;
  const { studentId, token } = value as Partial<SavedMoodleToken>;
  return typeof studentId === "string" && !!studentId &&
    typeof token === "object" && token !== null &&
    typeof token.signature === "string" && !!token.signature &&
    typeof token.wstoken === "string" && !!token.wstoken &&
    (token.privateToken === undefined || typeof token.privateToken === "string");
}

interface SchoolConnection {
  courseSelection: SchoolHttp;
  moodleToken: MoodleToken;
}

export interface SchoolSession {
  studentId: string;
  connection?: SchoolConnection;
}

export class SchoolPasswordRequired extends SchoolSessionExpired {
  constructor(readonly landing?: SchoolPage) {
    super();
  }
}

// Like Mac's SSOLoginService and Moodle sign-in, post the form even without an antiforgery token.
function credentialFields(fields: URLSearchParams, { studentId, password }: Credentials) {
  fields.set("Username", studentId);
  fields.set("Password", password);
  if (!fields.has("captcha")) fields.set("captcha", "");
  return fields;
}

async function signInToService(
  http: SchoolHttp, credentials: Credentials | undefined, posting: PasswordPosting, service?: URL,
  checkSession?: () => void, landing?: SchoolPage,
) {
  const destination = service ?? new URL(courseSelectionOrigin);
  const options = { checkSession };
  const isScoreSignIn = service?.origin === scoreRoot.origin;
  // Like Mac, the score sign-in reads each page whatever its HTTP status.
  const visit = (url: URL, form?: Parameters<SchoolHttp["visit"]>[1]) =>
    http.visit(url, form, options).catch((error: unknown) => {
      if (isScoreSignIn && error instanceof SchoolPageStatusError) return error.page;
      throw error;
    });
  const isPortalLogin = (page: SchoolPage) => destination.origin === portalOrigin &&
    page.url.origin === ssoOrigin && findLoginForm(readSchoolPage(page.html).forms);
  const portalLogin = landing && isPortalLogin(landing) ? landing : undefined;
  let page = portalLogin ?? await visit(destination);
  if (portalLogin || isPortalLogin(page)) {
    // The first visit can return a login form tied to the previous SSO session.
    checkSession?.();
    // Like Mac, a wait keeps the SSO session that is there.
    posting.checkWait();
    await http.clearSsoCookies();
    page = await visit(destination);
  }
  let posted = false;
  for (let step = 0; step < 6; step += 1) {
    const { forms, hasLoginError } = readSchoolPage(page.html);
    if (posting.interactive && posted && page.url.origin === ssoOrigin && hasLoginError &&
        page.url.pathname.toLowerCase() === "/account/login") {
      throw new SchoolResponseError("sign-in-failed", loginErrorMessage(page.html));
    }
    const login = findLoginForm(forms);
    if (login && page.url.origin === ssoOrigin) {
      if (!credentials) throw new SchoolSessionExpired();
      if (posted) throw new SchoolResponseError("sign-in-failed", loginErrorMessage(page.html));
      const action = new URL(login.action || page.url, page.url);
      // Like Mac, post the password only to the SSO sign-in host.
      if (action.origin !== ssoOrigin) throw new SchoolResponseError("invalid-response");
      const loginPage = page.url;
      page = await posting.post(() => visit(action, {
        fields: credentialFields(login.fields, credentials),
        loginPage,
      })).catch((error: unknown) => {
        // Like Mac, a sign-in page answering the password refuses it, whatever its HTTP status.
        if (error instanceof SchoolPageStatusError && error.page.url.origin === ssoOrigin &&
            findLoginForm(readSchoolPage(error.page.html).forms)) return error.page;
        throw error;
      });
      posted = true;
      continue;
    }

    const bridge = forms.find(isServiceBridge);
    if (bridge?.action) {
      const action = new URL(bridge.action, page.url);
      // Like Mac's SSOForms, a bridge may post to any school host.
      if (!isSchoolAddress(action)) throw new SchoolResponseError("invalid-response");
      page = await visit(action, { fields: bridge.fields });
      continue;
    }
    // An error page without the sign-in form is an invalid answer to an automatic post,
    // even if a previous SSO session still has valid cookies.
    if (!posting.interactive && posted && page.url.origin === ssoOrigin && hasLoginError) {
      throw new SchoolSignInErrorPage();
    }
    if (service && page.url.origin === service.origin && !login) {
      // Like Mac, a service page means signed in only while the SSO session lasts; the portal
      // serves a landing page and the score service an error page without one.
      if (!await http.hasSsoSession(checkSession)) break;
      return;
    }
    if (posted && await http.hasSsoSession(checkSession)) return;
    break;
  }
  if (!credentials) throw new SchoolSessionExpired();
  if (destination.origin === portalOrigin) throw new PortalServiceNotSignedIn();
  // Mac finds no sign-in form before posting the password, and an invalid response after it.
  throw new SchoolResponseError(posted ? "invalid-response" : "sign-in-form-not-found");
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

async function obtainMoodleToken(
  http: SchoolHttp, credentials: Credentials, posting: PasswordPosting, checkSession: () => void,
): Promise<MoodleToken> {
  const options = { checkSession };
  const launch = new URL("/admin/tool/mobile/launch.php", moodleOrigin);
  launch.search = new URLSearchParams({
    service: "moodle_mobile_app",
    passport: String(Math.floor(Math.random() * 1000)),
    urlscheme: "moodlemobile",
  }).toString();
  let page = await http.visit(launch, undefined, options);
  let posted = false;
  for (let step = 0; step < 6; step += 1) {
    if (page.url.origin === moodleOrigin) {
      const encoded = page.html.match(/["']moodlemobile:\/\/token=([A-Za-z0-9+/_-]+={0,2})["']/)?.[1];
      if (encoded) return decodeMoodleToken(encoded);
    }

    const { forms } = readSchoolPage(page.html);
    const bridge = forms.find(isOidcBridge);
    if (bridge?.action) {
      const action = new URL(bridge.action, page.url);
      if (action.origin !== moodleOrigin ||
          (action.pathname !== "/auth/oidc" && !action.pathname.startsWith("/auth/oidc/")) ||
          bridge.fields.has("Username") || bridge.fields.has("Password")) {
        throw new SchoolRequestError();
      }
      page = await http.visit(action, { fields: bridge.fields }, options);
      continue;
    }

    const login = forms.find(hasCredentialFields);
    // Like Mac's Moodle sign-in, a post that lands back on the sign-in address was refused.
    if (posted && page.url.origin === ssoOrigin && (login || page.url.pathname.toLowerCase() === "/account/login")) {
      throw new SchoolResponseError("sign-in-failed", loginErrorMessage(page.html));
    }
    if (login && page.url.origin === ssoOrigin) {
      const fields = new URLSearchParams();
      for (const name of ["__RequestVerificationToken", "ClientId", "ReturnUrl", "Uri"]) {
        fields.set(name, login.fields.get(name) ?? "");
      }
      for (const name of ["cf-turnstile-response", "h-captcha-response", "g-recaptcha-response"]) {
        fields.set(name, "");
      }
      const loginPage = page.url;
      page = await posting.post(() => http.visit(new URL(login.action || loginPage, loginPage), {
        fields: credentialFields(fields, credentials),
        loginPage,
      }, options));
      posted = true;
      continue;
    }
    break;
  }
  throw new SchoolRequestError();
}

/** Posts the saved password for one sign-in, through `StoredPasswordPosts`. */
type SendPassword = (signIn: (posting: PasswordPosting) => Promise<SchoolConnection | undefined>)
  => Promise<SchoolConnection | undefined>;

export class SchoolLogin {
  private readonly credentials: SecureStore<Credentials>;
  private readonly moodleTokens: SecureStore<SavedMoodleToken>;
  // Tokens Moodle has rejected. Keyed by webservice token, like Mac compares token strings, so a
  // token re-read from disk is recognised too. A still-valid token is never in here.
  private readonly rejectedMoodleTokens = new Set<string>();
  private moodleRenewalFailure?: { at: number; error: unknown };
  private readonly rememberedAccount: LocalCache<string>;
  private readonly posts: StoredPasswordPosts;
  private session: SchoolSession | undefined;
  private readLifetime = new AbortController();
  private portalSignIn?: { session: SchoolSession; page: URL };
  // The sign-in through `connect` under way, typed or the launch's own.
  private connecting?: Promise<SchoolLoginResult>;
  private renewal?: { session: SchoolSession; result: Promise<SchoolConnection | undefined> };
  private moodleRenewal?: { session: SchoolSession; result: Promise<SchoolConnection | undefined> };
  private sessionGeneration = 0;
  // Aborted at sign-out, which ends the departing account's requests. Like Mac, the school is not
  // waited for, so the next student's password can go out at once.
  private departure = new AbortController();
  // The launch's automatic sign-in of the account already published, which reads wait for.
  private launching?: { session: SchoolSession; done: Promise<unknown> };
  private readonly signedInAgainListeners = new Set<() => void>();

  constructor(profile: string, private readonly testOrigin: string | undefined, private readonly transientReads: TransientReads) {
    this.rememberedAccount = new LocalCache(join(profile, "school-account.json"),
      (value): value is string => typeof value === "string" && !!value.trim() && value.length <= 128);
    this.credentials = new SecureStore(join(profile, "school-credentials.json"), isCredentials);
    this.moodleTokens = new SecureStore(join(profile, "moodle-token.json"), isSavedMoodleToken);
    this.posts = new StoredPasswordPosts(join(profile, "school-password-refusals.json"), async () => {
      const session = this.session;
      if (!session) return;
      // Like Mac's StoredPasswordRetry: a refusal wait that expires always revalidates the school
      // first, then checks Moodle (reusing a valid token, harvesting a rejected or missing one).
      // Ordinary token expiry keeps its own Moodle-only renewal in `renewMoodleSession`.
      const renewed = await this.renew(session, session.connection,
        (signIn) => this.posts.sendRetry(session.studentId, signIn));
      if (renewed && this.session === session) {
        for (const listener of this.signedInAgainListeners) listener();
      }
    });
  }

  /** `listener` runs each time the try that ends a wait has signed in to the school again. */
  onSignedInAgain(listener: () => void) {
    this.signedInAgainListeners.add(listener);
  }

  /** The student of the sign-in saved on this computer, which `restore` would bring back. */
  async savedStudentId(): Promise<string | undefined> {
    return (await this.credentials.read())?.studentId ?? (await this.rememberedAccount.read())?.data;
  }

  /** When the sign-in saved on this computer was saved, which tells one saved sign-in from the next. */
  savedSignInAt(): Promise<string | undefined> {
    return this.credentials.savedAt();
  }

  getSession(): SchoolSession | undefined {
    return this.session;
  }

  /** The sign-in under way, if there is one: no renewal starts before it has its result. */
  signInUnderWay(): Promise<unknown> | undefined {
    return this.connecting;
  }

  storedPasswordPostSnapshot() {
    return this.posts.snapshot();
  }

  async readWithRetry<T>(session: SchoolSession, read: () => Promise<T>) {
    if (session !== this.session) throw new SchoolSessionExpired();
    return this.transientReads.run(read, {
      signal: this.readLifetime.signal,
      isTransient: isTransientSchoolRead,
      passwordPosts: () => this.storedPasswordPostSnapshot(),
    });
  }

  private endReads() {
    this.readLifetime.abort(new SchoolSessionExpired());
    this.readLifetime = new AbortController();
  }

  transcript(session: SchoolSession, { allowCookieSignIn = false, readAnyStatus = false } = {}) {
    return this.readServicePage(session, scoreRoot, scoreDisplay, ({ url, html }) => {
      if (url.href !== scoreDisplay.href) return;
      const isSignInPage = readSchoolPage(html).forms.some(({ id, fields }) => {
        const names = Array.from(fields.keys(), (name) => name.toLowerCase());
        return id === "loginForm" || (names.includes("username") && names.includes("password"));
      });
      if (!isSignInPage) return html;
    }, { allowCookieSignIn, readAnyStatus });
  }

  async getScoreHistory(session: SchoolSession) {
    // Scores can establish their service session with the SSO cookies from manual sign-in. Like Mac,
    // read the score page whatever its status: an SSO form signs in again, any other body is parsed.
    let html: string;
    try {
      html = await this.transcript(session, { allowCookieSignIn: true, readAnyStatus: true });
    } catch (error) {
      // With the saved password Mac shows its redirectedToSSO text; without it, the student signs in again.
      if (error instanceof SchoolServiceRetryExpired && await this.hasSavedPassword(session)) {
        throw new SchoolResponseError("redirected-to-sso");
      }
      throw error;
    }
    try {
      return parseScoreHistory(html);
    } catch {
      return null;
    }
  }

  private async hasSavedPassword(session: SchoolSession) {
    const saved = await this.credentials.read().catch(() => undefined);
    return saved?.studentId === session.studentId;
  }

  async informationSystem(session: SchoolSession, language: InformationSystemLanguage) {
    const page = informationSystemPage(language);
    try {
      return await this.readServicePage(session, page, page, parseInformationSystem);
    } catch (error) {
      if (error instanceof SchoolPasswordRequired && this.session === session) {
        // With no credentials for SSO recovery, use the final-read classification for a portal landing.
        if (error.landing?.url.origin === page.origin) parseInformationSystem(error.landing, true);
        this.portalSignIn = { session, page };
      }
      throw error;
    }
  }

  private async readServicePage<T>(
    session: SchoolSession, service: URL, url: URL,
    read: (page: SchoolPage, retried: boolean) => T | undefined,
    { allowCookieSignIn = false, readAnyStatus = false } = {},
  ) {
    if (service.origin !== url.origin) throw new SchoolRequestError();
    const connection = session.connection ?? await this.renewSession(session);
    const checkSession = () => {
      if (session !== this.session) throw new SchoolSessionExpired();
    };
    checkSession();
    if (!connection) throw new SchoolPasswordRequired();
    const http = connection.courseSelection;
    const data = await http.readServicePage(url, {
      checkSession,
      read,
      readAnyStatus,
      signIn: (landing) => this.posts.send(session.studentId, async (posting) => {
        const saved = await this.credentials.read();
        checkSession();
        const credentials = saved?.studentId === session.studentId ? saved : undefined;
        if (!credentials && !allowCookieSignIn) throw new SchoolPasswordRequired(landing);
        await signInToService(http, credentials, posting, service, checkSession, landing);
      }),
    });
    checkSession();
    return data;
  }

  /** Whether a password is saved that the school has not called wrong. */
  async signsInByItself(studentId: string) {
    const saved = await this.credentials.read();
    return saved?.studentId === studentId && !await this.posts.isWrongPassword(studentId);
  }

  /** Returns a check that holds until the next sign-out. */
  watchSignOut() {
    const generation = this.sessionGeneration;
    return () => generation === this.sessionGeneration;
  }

  async signOut(): Promise<void> {
    this.sessionGeneration += 1;
    this.departure.abort(new SchoolSessionExpired());
    this.departure = new AbortController();
    this.session = undefined;
    this.endReads();
    this.portalSignIn = undefined;
    this.renewal = undefined;
    this.moodleRenewal = undefined;
    this.moodleRenewalFailure = undefined;
    this.rejectedMoodleTokens.clear();
    this.posts.signedOut();
    await Promise.all([
      this.credentials.clear(), this.moodleTokens.clear(), this.rememberedAccount.clear(), this.posts.forget(),
    ]);
  }

  signIn({ studentId, password }: Credentials): Promise<SchoolLoginResult> {
    return this.connect({ studentId: studentId.trim().toUpperCase(), password }, true);
  }

  /**
   * Publishes the saved account and then signs it in. Like Mac, a saved sign-in shows the app at once:
   * `published` runs while the automatic sign-in is still under way, with no school connection yet.
   */
  async restore(online: boolean, published?: () => Promise<void>): Promise<SchoolSession | undefined> {
    const generation = this.sessionGeneration;
    if (!online) {
      const account = await this.rememberedAccount.read();
      if (generation !== this.sessionGeneration || this.session || !account) return undefined;
      return this.session = { studentId: account.data };
    }
    const saved = await this.credentials.read();
    if (!saved || generation !== this.sessionGeneration || this.session) return undefined;
    // Like Mac, a saved account stays signed in when the school connection fails. The
    // student's caches remain available and a later refresh can renew the connection.
    const session = this.session = { studentId: saved.studentId };
    const done = this.connect(saved, false).finally(() => { this.launching = undefined; });
    this.launching = { session, done };
    await published?.();
    await done;
    return generation === this.sessionGeneration ? this.session : undefined;
  }

  renewSession(session: SchoolSession, expired = session.connection): Promise<SchoolConnection | undefined> {
    return this.renew(session, expired, (signIn) => this.posts.send(session.studentId, signIn));
  }

  renewMoodleSession(session: SchoolSession, rejected: SchoolConnection): Promise<SchoolConnection | undefined> {
    return this.renewMoodle(session, rejected, (signIn) => this.posts.send(session.studentId, signIn));
  }

  private renewMoodle(session: SchoolSession, rejected: SchoolConnection, send: SendPassword) {
    if (this.session !== session) return Promise.resolve(undefined);
    if (this.moodleRenewal?.session === session) return this.moodleRenewal.result;
    // A sign-in is on its way, so no new renewal starts.
    if (this.connecting) return Promise.resolve(undefined);
    const current = session.connection;
    const token = rejected.moodleToken;
    if (!current || current.moodleToken !== token) return Promise.resolve(current);
    const firstRejection = !this.rejectedMoodleTokens.has(token.wstoken);
    this.rejectedMoodleTokens.add(token.wstoken);
    const generation = this.sessionGeneration;
    // Use the same queue as SSO, and keep the school connection it leaves in place.
    const result = send(async (posting) => {
      const connection = session.connection;
      if (this.session !== session || !connection || connection.moodleToken !== token) return undefined;
      if (firstRejection) {
        await this.moodleTokens.clear().catch(() => {});
        if (this.session !== session) return undefined;
      }
      const saved = await this.credentials.read();
      if (this.session !== session || saved?.studentId !== session.studentId) return undefined;
      posting.checkWait();
      this.checkMoodleRenewalPause();
      const moodleToken = await this.harvestMoodleToken(saved, posting, generation, session);
      if (this.session !== session) return undefined;
      const renewed = { courseSelection: connection.courseSelection, moodleToken };
      session.connection = renewed;
      await this.saveMoodleToken(session.studentId, moodleToken, generation);
      return this.session === session ? renewed : undefined;
    }).catch((error: unknown) => {
      if (this.session === session) throw error;
      return undefined;
    }).finally(() => {
      if (this.moodleRenewal?.result === result) this.moodleRenewal = undefined;
    });
    this.moodleRenewal = { session, result };
    return result;
  }

  private renew(
    session: SchoolSession, expired: SchoolConnection | undefined, send: SendPassword,
  ): Promise<SchoolConnection | undefined> {
    if (this.session !== session) return Promise.resolve(undefined);
    // A Moodle-only replacement can leave the very same school cookies expired.
    if (session.connection?.courseSelection !== expired?.courseSelection) return Promise.resolve(session.connection);
    if (this.renewal?.session === session) return this.renewal.result;
    if (this.launching?.session === session) return this.launching.done.then(() => this.renew(session, expired, send));
    if (this.connecting) return Promise.resolve(undefined);

    const result = this.reconnect(session, send).finally(() => {
      if (this.renewal?.result === result) this.renewal = undefined;
    });
    this.renewal = { session, result };
    return result;
  }

  /**
   * The Moodle token that takes no password: the live connection's, else the saved one. A token
   * Moodle rejected is never reused, wherever it is read from; a still-valid one is, as it is.
   */
  async heldMoodleToken(session: SchoolSession): Promise<MoodleToken | undefined> {
    const token = session.connection?.moodleToken ?? await this.readMoodleToken(session.studentId);
    return token && !this.rejectedMoodleTokens.has(token.wstoken) ? token : undefined;
  }

  private async reconnect(session: SchoolSession, send: SendPassword): Promise<SchoolConnection | undefined> {
    try {
      return await send(async (posting) => {
        const saved = await this.credentials.read();
        if (this.session !== session || saved?.studentId !== session.studentId) return undefined;
        const cachedToken = await this.heldMoodleToken(session);
        if (this.session !== session) return undefined;
        const generation = this.sessionGeneration;
        const connection = await this.authenticate(saved, posting, generation, cachedToken, session);
        if (this.session !== session) return undefined;
        session.connection = connection;
        if (connection.moodleToken !== cachedToken) {
          await this.saveMoodleToken(session.studentId, connection.moodleToken, generation);
        }
        return this.session === session ? connection : undefined;
      });
    } catch (error) {
      if (this.session !== session) return undefined;
      throw error;
    }
  }

  /** `generation` is the sign-in this belongs to: after a sign-out, nothing more is posted for it. */
  private async authenticate(
    credentials: Credentials, posting: PasswordPosting, generation: number, cachedToken?: MoodleToken,
    renewing?: SchoolSession,
  ): Promise<SchoolConnection> {
    const checkSession = () => {
      if (generation !== this.sessionGeneration) throw new SchoolSessionExpired();
    };
    if (renewing && !cachedToken) posting.checkWait();
    const courseSelection = new SchoolHttp(this.testOrigin, undefined, this.departure.signal);
    await signInToService(courseSelection, credentials, posting, undefined, checkSession);
    checkSession();
    await posting.schoolAccepted();
    // Like Mac's refreshTokenIfNeeded, the harvest pause holds back only harvesting a token: the
    // school sign-in above still runs (a refusal retry included), and a valid cached token is
    // reused without harvesting at all.
    if (renewing && !cachedToken) this.checkMoodleRenewalPause();
    const moodleToken = cachedToken ?? await this.harvestMoodleToken(credentials, posting, generation, renewing);
    return { courseSelection, moodleToken };
  }

  private checkMoodleRenewalPause() {
    const failure = this.moodleRenewalFailure;
    if (!failure) return;
    const age = Date.now() - failure.at;
    if (age >= 0 && age < moodleRenewalPause) throw failure.error;
  }

  private async harvestMoodleToken(
    credentials: Credentials, posting: PasswordPosting, generation: number, renewing?: SchoolSession,
  ): Promise<MoodleToken> {
    const checkSession = () => {
      if (generation !== this.sessionGeneration) throw new SchoolSessionExpired();
    };
    checkSession();
    try {
      const moodleToken = await obtainMoodleToken(moodleHttp(this.testOrigin, this.departure.signal), credentials, posting, checkSession);
      if (renewing && this.session === renewing) this.moodleRenewalFailure = undefined;
      return moodleToken;
    } catch (error) {
      // Like Mac, a failed token harvest pauses automatic renewal. Network failures
      // can be tried again at once, and password refusals use their own schedule.
      if (renewing && this.session === renewing && !(error instanceof SchoolSessionExpired) &&
          !(error instanceof SchoolRequestError && (error.kind === "unreachable" || error.kind === "invalid-credentials"))) {
        this.moodleRenewalFailure = { at: Date.now(), error };
      }
      throw error;
    }
  }

  /** `remember` marks a typed password; otherwise the app is posting the saved one by itself. */
  private async connect(credentials: Credentials, remember: boolean): Promise<SchoolLoginResult> {
    // Like Mac, a typed sign-in waits for an automatic one under way; an automatic one gives way.
    if (this.connecting || (!remember && (this.renewal || this.moodleRenewal))) return { ok: false, error: "busy" };
    const generation = this.sessionGeneration;
    const establish = () => this.establish(credentials, remember, generation);
    // A typed sign-in holds its turn until the new session is in place, so that a queued
    // automatic one finds it there and does not post the password saved before.
    this.connecting = remember ? this.posts.takeTurn(establish) : establish();
    try {
      return await this.connecting;
    } finally {
      this.connecting = undefined;
    }
  }

  /** Signs in and publishes the session. A sign-out since `generation` leaves nothing posted or kept. */
  private async establish(
    credentials: Credentials, remember: boolean, generation: number,
  ): Promise<SchoolLoginResult> {
    try {
      const { studentId } = credentials;
      const cachedToken = remember ? undefined : await this.readMoodleToken(studentId);
      // The student may have signed out while a typed sign-in waited for its turn.
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      const connection = remember ? await this.authenticate(credentials, this.posts.typed, generation)
        : await this.posts.send(studentId, (posting) => this.authenticate(credentials, posting, generation, cachedToken));
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      if (remember) await this.posts.forget().catch(() => {});
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      const passwordSaved = !remember || await this.credentials.write(credentials).catch(() => false);
      if (!passwordSaved) {
        // An earlier account's credentials must not be used at the next launch.
        await this.credentials.clear().catch(() => {});
      }
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      if (!passwordSaved) {
        await this.moodleTokens.clear().catch(() => {});
      } else if (connection.moodleToken !== cachedToken) {
        await this.saveMoodleToken(studentId, connection.moodleToken, generation);
      }
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      await this.rememberedAccount.update((previous) =>
        generation === this.sessionGeneration && previous !== studentId ? studentId : undefined).catch(() => {});
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      const portal = this.portalSignIn;
      if (!passwordSaved && portal?.session.studentId === studentId && portal.session === this.session) {
        // Use the freshly entered password while it is available, before publishing the new session.
        await signInToService(connection.courseSelection, credentials, this.posts.typed, portal.page, () => {
          if (generation !== this.sessionGeneration) throw new SchoolSessionExpired();
        }).catch(() => {
          // A portal outage does not prevent sign-in to the other school services.
        });
      }
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      this.portalSignIn = undefined;
      this.moodleRenewalFailure = undefined;
      // The launch's sign-in completes the session it published, so what was read for it still counts.
      if (!remember && this.session?.studentId === studentId) {
        this.session.connection = connection;
      } else {
        this.session = { studentId, connection };
        this.endReads();
      }
      return { ok: true, studentId, passwordSaved };
    } catch (error) {
      if (generation !== this.sessionGeneration) return { ok: false, error: "busy" };
      return { ok: false, error: error instanceof SchoolRequestError ? error.kind : "school-unavailable" };
    }
  }

  private async readMoodleToken(studentId: string) {
    const saved = await this.moodleTokens.read();
    return saved?.studentId === studentId ? saved.token : undefined;
  }

  private async saveMoodleToken(studentId: string, token: MoodleToken, generation: number) {
    if (!await this.moodleTokens.write({ studentId, token }).catch(() => false) &&
        generation === this.sessionGeneration) {
      await this.moodleTokens.clear().catch(() => {});
    }
  }
}
