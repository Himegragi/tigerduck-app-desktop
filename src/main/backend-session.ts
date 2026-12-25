import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BackendSignInError } from "../shared/desktop-api";
import type { BackendHttp } from "./backend-http";
import { LocalCache } from "./local-cache";
import { SecureStore } from "./secure-store";

const deviceIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const maxRefreshSends = 2;
const refreshRetryDelay = 60_000;
// Mac's BackendSignIn.loginLimitPause: how long a refused or unanswered sign-in holds back the next automatic one.
const signInPause = 5 * 60_000;
// Failures that happen before a connection exists, so the server never saw the request.
const undeliveredCodes = new Set([
  "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "EHOSTDOWN", "EHOSTUNREACH", "ENETDOWN", "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const maxTimerDelay = 2_147_483_647;

function wasNeverSent(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && typeof error.code === "string" && undeliveredCodes.has(error.code)) return true;
  return wasNeverSent(error.cause);
}

interface MoodleSignIn {
  studentId: string;
  moodleToken: { wstoken: string; privateToken?: string };
}

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  refreshSends: number;
}

interface Session extends TokenPair {
  studentId: string;
  deviceId: string;
  /** The root of the backend that issued the tokens. They are only ever sent back to it. */
  backend: string;
}

/** Whose session a note on disk is about. */
interface SessionOwner {
  studentId: string;
  backend: string;
}

/** A session ended elsewhere whose sign-out has not finished. It names no password or token. */
interface PendingSignOut extends SessionOwner {
  expiresAt?: number;
  /** When the school sign-in in place then was saved, `null` if none was. */
  signIn?: string | null;
}

/** A saved session whose refresh token is used up, when its file could be neither replaced nor deleted. */
interface SpentSession extends SessionOwner {
  expiresAt: number;
}

function isPendingSignOut(value: unknown): value is PendingSignOut {
  if (typeof value !== "object" || value === null) return false;
  const { studentId, backend } = value as Partial<PendingSignOut>;
  return typeof studentId === "string" && !!studentId && typeof backend === "string" && !!backend;
}

function isSpentSession(value: unknown): value is SpentSession {
  return isPendingSignOut(value) && typeof (value as Partial<SpentSession>).expiresAt === "number";
}

/** Sessions saved before the app could change its backend do not name one. */
type StoredSession = Omit<Session, "backend"> & { backend?: string };

function isSession(value: unknown): value is StoredSession {
  if (typeof value !== "object" || value === null) return false;
  const { accessToken, refreshToken, expiresAt, refreshSends, studentId, deviceId, backend } = value as Partial<Session>;
  if (backend !== undefined && (typeof backend !== "string" || !URL.canParse(backend))) return false;
  return typeof accessToken === "string" && !!accessToken &&
    typeof refreshToken === "string" && !!refreshToken &&
    typeof expiresAt === "number" && Number.isSafeInteger(expiresAt) && expiresAt > 0 &&
    typeof refreshSends === "number" && Number.isInteger(refreshSends) &&
    refreshSends >= 0 && refreshSends <= maxRefreshSends &&
    typeof studentId === "string" && !!studentId && typeof deviceId === "string" && !!deviceId;
}

function parseTokenPair(value: Record<string, unknown>): TokenPair {
  const { access_token, refresh_token, expires_in, token_type } = value;
  if (typeof access_token !== "string" || !access_token ||
      typeof refresh_token !== "string" || !refresh_token ||
      typeof expires_in !== "number" || !Number.isSafeInteger(expires_in) || expires_in < 0 ||
      token_type !== "Bearer") {
    throw new Error("Invalid TigerDuck session response");
  }
  const expiresAt = Date.now() + expires_in * 1_000;
  if (!Number.isSafeInteger(expiresAt)) throw new Error("Invalid TigerDuck token expiry");
  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt,
    refreshSends: 0,
  };
}

export class BackendSession {
  private readonly installId: LocalCache<string>;
  private readonly storage: SecureStore<StoredSession>;
  private readonly revocation: LocalCache<PendingSignOut>;
  private readonly spent: LocalCache<SpentSession>;
  private hasStoredSession = false;
  private session: Session | undefined;
  private pending: Promise<void>;
  private lastExchangeFailure?: { studentId: string; at: number };
  private revokedStudent?: string;
  private revocationListener?: (studentId: string) => void;
  private refreshTimer: NodeJS.Timeout | undefined;

  constructor(
    profile: string,
    private readonly appVersion: string,
    private readonly http: BackendHttp,
    private readonly savedSignInAt: () => Promise<string | undefined>,
  ) {
    this.installId = new LocalCache(join(profile, "client-device-id.json"),
      (value): value is string => typeof value === "string" && deviceIdPattern.test(value));
    this.storage = new SecureStore(join(profile, "tigerduck-session.json"), isSession);
    this.revocation = new LocalCache(join(profile, "pending-sign-out.json"), isPendingSignOut);
    this.spent = new LocalCache(join(profile, "tigerduck-spent-session.json"), isSpentSession);
    this.pending = this.restore();
  }

  /** Hears that the backend in use ended this computer's session for `studentId`. */
  onSessionRevoked(listener: (studentId: string) => void) {
    this.revocationListener = listener;
  }

  /** Whether that ending still stands: a later sign-in replaces it. */
  isRevoked(studentId: string) {
    return this.revokedStudent === studentId;
  }

  /** The student of the backend in use whose revoked session still waits to be signed out. */
  async pendingSignOut(): Promise<string | undefined> {
    const record = (await this.revocation.read().catch(() => undefined))?.data;
    if (record?.backend !== this.http.currentRoot() || !await this.stillStands(record)) return undefined;
    return record.studentId;
  }

  /**
   * A school sign-in saved since the ending was recorded replaces it, even when TigerDuck has not
   * answered that sign-in yet or the record cannot be removed.
   */
  private async stillStands({ signIn }: PendingSignOut) {
    if (signIn === undefined) return true;
    const current = await this.savedSignInAt().catch(() => undefined);
    return current === undefined || current === signIn;
  }

  settlePendingSignOut(): Promise<void> {
    return this.revocation.clear().catch((error: unknown) => console.error("Unable to remove the pending sign-out", error));
  }

  signIn(credentials: MoodleSignIn, isCurrent: () => boolean): Promise<BackendSignInError | undefined> {
    return this.enqueue(async () => {
      if (!isCurrent()) return "backend-unavailable";
      this.revokedStudent = undefined;
      const error = await this.exchange(credentials, isCurrent);
      // Only here, behind any refresh still under way: one of those could record the ending again.
      if (isCurrent()) await this.settlePendingSignOut();
      return error;
    });
  }

  resume(credentials: MoodleSignIn, isCurrent: () => boolean): Promise<BackendSignInError | undefined> {
    return this.enqueue(() => {
      if (!isCurrent() || this.revokedStudent === credentials.studentId) return Promise.resolve(undefined);
      const { session, lastExchangeFailure } = this;
      if (session?.studentId === credentials.studentId && session.backend === this.http.currentRoot() &&
          session.refreshSends < maxRefreshSends) {
        return Promise.resolve(undefined);
      }
      if (lastExchangeFailure?.studentId === credentials.studentId &&
          Date.now() - lastExchangeFailure.at >= 0 && Date.now() - lastExchangeFailure.at < signInPause) {
        return Promise.resolve(undefined);
      }
      return this.exchange(credentials, isCurrent);
    });
  }

  private async exchange(credentials: MoodleSignIn, isCurrent: () => boolean) {
    const error = await this.exchangeMoodleToken(credentials, isCurrent);
    if (isCurrent()) this.lastExchangeFailure = error ? { studentId: credentials.studentId, at: Date.now() } : undefined;
    return error;
  }

  getAuthorization() {
    return this.enqueue(async () => {
      const session = this.session;
      // A token is never offered for a backend other than the one that issued it.
      if (!session || session.expiresAt <= Date.now() || session.backend !== this.http.currentRoot()) return undefined;
      const clientDeviceId = (await this.installId.read())?.data;
      if (!clientDeviceId) return undefined;
      const { accessToken, studentId, deviceId, backend } = session;
      return { accessToken, studentId, deviceId, clientDeviceId, backend };
    });
  }

  /** This installation's client device ID, made on first use like Mac's `PushIdentity`. */
  async clientDeviceId(): Promise<string> {
    await this.installId.update((id) => id ? undefined : randomUUID());
    const id = (await this.installId.read())?.data;
    if (!id) throw new Error("Client device ID unavailable");
    return id;
  }

  refreshAuthorization(rejectedToken: string, account: { studentId: string; isCurrent(): boolean }) {
    return this.enqueue(async () => {
      const session = this.session;
      if (account.isCurrent() && session?.studentId === account.studentId &&
          session.accessToken === rejectedToken && session.refreshSends < maxRefreshSends) {
        await this.refresh(session);
      }
    });
  }

  /**
   * An ordinary request was answered `session_revoked`. The backend says that of an access token
   * whose refresh token merely rotated too, so only the refresh's answer ends the session.
   */
  confirmRevocation(rejectedToken: string) {
    return this.enqueue(async () => {
      const session = this.session;
      // An unanswered send leaves the last one for the expiry, so failing requests cannot use both up.
      if (session?.accessToken === rejectedToken && session.backend === this.http.currentRoot() &&
          session.refreshSends === 0) {
        await this.refresh(session);
      }
    });
  }

  /** Whether a TigerDuck session is held, saved or in memory. */
  isSignedIn(): Promise<boolean> {
    return this.enqueue(async () => this.session !== undefined);
  }

  detach(): Promise<Session | undefined> {
    return this.enqueue(() => this.clearSession());
  }

  async signOut(): Promise<void> {
    const session = await this.detach();
    if (!session) return;
    const { accessToken, backend } = session;

    try {
      // Auth logout is mounted in v3 and accepts the same session tokens as v4.
      const response = await this.http.fetch("/v3/auth/logout", {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      }, backend);
      await response.body?.cancel();
      if (!response.ok) console.warn("TigerDuck session revocation failed");
    } catch {
      // Local sign-out still succeeds when the server is unreachable.
      console.warn("TigerDuck session revocation failed");
    }
  }

  private async clearSession() {
    const session = this.session;
    this.session = undefined;
    clearTimeout(this.refreshTimer);
    await this.storage.clear();
    this.hasStoredSession = false;
    await this.forgetSpent();
    return session;
  }

  /** Only once the used token is gone from the session file, as the note is what stops its reuse. */
  private forgetSpent() {
    return this.spent.clear().catch((error: unknown) => console.error("Unable to remove the spent session note", error));
  }

  private async restore() {
    const stored = await this.storage.read();
    if (!stored) return;
    // Before the backend could be changed, every session came from the backend in use.
    const session = { ...stored, backend: stored.backend ?? this.http.currentRoot() };
    // Its token must not be presented again: the backend ended the session, or has seen the token.
    if (await this.isDead(session)) {
      await this.storage.clear().then(() => this.forgetSpent(), () => {});
      return;
    }
    this.session = session;
    this.hasStoredSession = true;
    this.scheduleRefresh(session);
  }

  private async isDead({ studentId, backend, expiresAt }: Session) {
    const about = (note: SessionOwner) => note.studentId === studentId && note.backend === backend;
    const revoked = (await this.revocation.read().catch(() => undefined))?.data;
    // The ended session itself stays ended, whatever sign-in has been saved since.
    if (revoked && about(revoked) && (revoked.expiresAt === expiresAt || await this.stillStands(revoked))) return true;
    const spent = (await this.spent.read().catch(() => undefined))?.data;
    if (!spent) return false;
    if (about(spent) && spent.expiresAt === expiresAt) return true;
    // The file has been written over since.
    await this.forgetSpent();
    return false;
  }

  private async exchangeMoodleToken(
    { studentId, moodleToken }: MoodleSignIn, isCurrent: () => boolean,
  ): Promise<BackendSignInError | undefined> {
    try {
      await this.clearSession();
      if (!isCurrent()) return "backend-unavailable";
      await this.installId.update((id) => id ? undefined : randomUUID());
      if (!isCurrent()) return "backend-unavailable";
      const clientDeviceId = (await this.installId.read())?.data;
      if (!clientDeviceId || !isCurrent()) return "backend-unavailable";

      const backend = this.http.currentRoot();
      const response = await this.postAuth(backend, "login", {
        student_id: studentId,
        moodle_token: moodleToken.wstoken,
        moodle_private_token: moodleToken.privateToken,
        device_info: {
          client_device_id: clientDeviceId,
          platform: process.platform === "win32" ? "windows" : "linux",
          app_version: this.appVersion,
        },
      });
      const value = await response.json() as Record<string, unknown>;
      if (!isCurrent()) return "backend-unavailable";
      if (!response.ok) {
        if (value.error === "moodle_unreachable") return "moodle-unreachable";
        if (value.error === "moodle_verification_failed") return "moodle-verification-failed";
        return "backend-unavailable";
      }
      if (typeof value.device_id !== "string" || !value.device_id) return "backend-unavailable";
      this.session = { ...parseTokenPair(value), studentId, deviceId: value.device_id, backend };
      this.hasStoredSession = await this.storage.write(this.session).catch(() => false);
      this.scheduleRefresh(this.session);
    } catch {
      return "backend-unavailable";
    }
  }

  private scheduleRefresh(session: Session, minimumDelay = 0) {
    clearTimeout(this.refreshTimer);
    if (session.refreshSends >= maxRefreshSends) return;
    const delay = Math.min(maxTimerDelay, Math.max(minimumDelay, session.expiresAt - Date.now()));
    this.refreshTimer = setTimeout(() => {
      void this.enqueue(async () => {
        if (this.session !== session) return;
        if (session.expiresAt > Date.now()) this.scheduleRefresh(session);
        else await this.refresh(session);
      });
    }, delay);
    this.refreshTimer.unref();
  }

  private async refresh(session: Session) {
    // A failed or interrupted request may already have been delivered.
    // Save the reservation before sending so a restart cannot reset the limit.
    const reserved = { ...session, refreshSends: session.refreshSends + 1 };
    const stored = await this.storage.write(reserved).catch(() => false);
    if (!stored && this.hasStoredSession) {
      this.scheduleRefresh(session, refreshRetryDelay);
      return;
    }
    this.hasStoredSession = stored;
    if (stored) await this.forgetSpent();
    session.refreshSends = reserved.refreshSends;
    // Read before asking: a sign-in saved while the backend answers is not the one it speaks of.
    const signIn = await this.savedSignInAt().then((at) => at ?? null, () => undefined);
    try {
      const response = await this.postAuth(session.backend, "refresh", { refresh_token: session.refreshToken });
      if (response.ok) {
        const tokens = parseTokenPair(await response.json());
        if (tokens.refreshToken === session.refreshToken) throw new Error("TigerDuck did not rotate its refresh token");
        this.session = { ...session, ...tokens };
        if (await this.storage.write(this.session).catch(() => false)) {
          this.hasStoredSession = true;
          await this.forgetSpent();
        } else if (this.hasStoredSession) {
          // The saved token is now a used one. A restart that presented it would be answered like a
          // revoked session, so it is deleted; the next launch signs in afresh instead. If it cannot
          // be deleted either, that launch is told to leave it alone.
          const { studentId, backend, expiresAt } = session;
          await this.storage.clear().catch(() =>
            this.spent.write({ studentId, backend, expiresAt }).catch(() => {}));
          this.hasStoredSession = false;
        }
        this.scheduleRefresh(this.session);
        return;
      }
      if (response.status === 401) {
        const error = await response.json().catch(() => undefined);
        // Of the refusals, only this one says the session was ended. The backend also gives it for a
        // refresh token used again after its successor, which cannot be told apart from here.
        const revoked = error?.error === "session_revoked" && session.backend === this.http.currentRoot();
        if (revoked) {
          this.revokedStudent = session.studentId;
          // Written first, so that quitting before the sign-out has finished does not undo it.
          const { studentId, backend, expiresAt } = session;
          await this.revocation.write({ studentId, backend, expiresAt, signIn })
            .catch((error: unknown) => console.error("Unable to record the pending sign-out", error));
        }
        await this.clearSession().catch((error: unknown) => console.error("Unable to delete the session", error));
        if (revoked) this.revocationListener?.(session.studentId);
        return;
      }
      await response.body?.cancel();
    } catch (error) {
      // A later request may recover a rotated pair whose response was lost. A request that never
      // left cannot have rotated anything, so an unreachable backend does not use the sends up.
      if (wasNeverSent(error)) {
        session.refreshSends -= 1;
        await this.storage.write(session).catch(() => false);
      }
    }
    this.scheduleRefresh(session, refreshRetryDelay);
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private postAuth(backend: string, operation: "login" | "refresh", body: object) {
    return this.http.fetch(`/v4/auth/${operation}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }, backend);
  }
}
