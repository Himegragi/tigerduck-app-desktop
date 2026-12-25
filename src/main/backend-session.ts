import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BackendSignInError } from "../shared/desktop-api";
import { maxRefreshSends, parseTokenPair, postAuth, wasNeverSent, type SessionOwner, type TokenPair } from "./backend-auth";
import type { BackendHttp } from "./backend-http";
import { DepartingSessions } from "./departing-sessions";
import { describeDevice, type DeviceInfo } from "./device-info";
import { finishBeforeQuit, LocalCache } from "./local-cache";
import { SecureStore } from "./secure-store";

const deviceIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const refreshRetryDelay = 60_000;
// Mac's BackendSignIn.loginLimitPause: how long a refused or unanswered sign-in holds back the next automatic one.
const signInPause = 5 * 60_000;
const maxTimerDelay = 2_147_483_647;

interface MoodleSignIn {
  studentId: string;
  moodleToken: { wstoken: string; privateToken?: string };
}

interface Session extends TokenPair, SessionOwner {
  deviceId: string;
  /**
   * A later sign-in was sent and nothing says that the backend refused it. Accepting that one ends this
   * session, so its end would not mean that it was ended elsewhere: like Mac, a later sync then signs
   * in again. Until a refresh succeeds the two cannot be told apart.
   */
  maybeReplaced?: boolean;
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
  const { accessToken, refreshToken, expiresAt, refreshSends, studentId, deviceId, backend, maybeReplaced } =
    value as Partial<Session>;
  if (maybeReplaced !== undefined && typeof maybeReplaced !== "boolean") return false;
  if (backend !== undefined && (typeof backend !== "string" || !URL.canParse(backend))) return false;
  return typeof accessToken === "string" && !!accessToken &&
    typeof refreshToken === "string" && !!refreshToken &&
    typeof expiresAt === "number" && Number.isSafeInteger(expiresAt) && expiresAt > 0 &&
    typeof refreshSends === "number" && Number.isInteger(refreshSends) &&
    refreshSends >= 0 && refreshSends <= maxRefreshSends &&
    typeof studentId === "string" && !!studentId && typeof deviceId === "string" && !!deviceId;
}

export class BackendSession {
  private readonly installId: LocalCache<string>;
  private readonly storage: SecureStore<StoredSession>;
  private readonly revocation: LocalCache<PendingSignOut>;
  private readonly spent: LocalCache<SpentSession>;
  private readonly departing: DepartingSessions;
  private hasStoredSession = false;
  private session: Session | undefined;
  private pending: Promise<void>;
  private lastExchangeFailure?: { studentId: string; at: number };
  private revokedStudent?: string;
  private revocationListener?: (studentId: string) => void;
  private refreshTimer: NodeJS.Timeout | undefined;
  private signIns = 0;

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
    this.departing = new DepartingSessions(profile, http, () => this.clientDeviceId());
    this.pending = this.restore();
    this.departing.retry(this.pending.then(() => this.session));
  }

  /** Changes with every sign-in to TigerDuck, automatic ones included. Each registers the device again. */
  get signInCount() {
    return this.signIns;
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
      if (this.usableSession(credentials.studentId)) return Promise.resolve(undefined);
      const { lastExchangeFailure } = this;
      if (lastExchangeFailure?.studentId === credentials.studentId &&
          Date.now() - lastExchangeFailure.at >= 0 && Date.now() - lastExchangeFailure.at < signInPause) {
        return Promise.resolve(undefined);
      }
      return this.exchange(credentials, isCurrent);
    });
  }

  /** The session held, if it is this student's with the backend in use and can still be renewed. */
  private usableSession(studentId: string): Session | undefined {
    const { session } = this;
    return session?.studentId === studentId && session.backend === this.http.currentRoot() &&
      session.refreshSends < maxRefreshSends ? session : undefined;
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

  async deviceInfo(): Promise<DeviceInfo> {
    return describeDevice(await this.clientDeviceId(), this.appVersion);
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

  /**
   * Like Mac, a sign-out deletes this device, which also ends its sessions on the backend. It is over
   * once nothing is left here: the delete is sent after it, before any later sign-in.
   */
  signOut(): Promise<void> {
    const signedOut = this.enqueue(async () => {
      const { session } = this;
      const kept = !!session && await this.departing.keep(session);
      await this.clearSession();
      if (session) this.departing.unregister(session, kept);
    });
    // It may still wait behind a refresh or a sign-in that TigerDuck has not answered.
    finishBeforeQuit(signedOut);
    return signedOut;
  }

  private async clearSession() {
    this.session = undefined;
    clearTimeout(this.refreshTimer);
    await this.storage.clear();
    this.hasStoredSession = false;
    await this.forgetSpent();
  }

  /**
   * Saves the session in use. A restart must not present the token of the one it `replaced`, so a file
   * that cannot be written over is deleted, and the next launch signs in afresh. If it cannot be
   * deleted either, that launch is told to leave it alone.
   */
  private async saveSession(session: Session, replaced: Session | undefined) {
    if (await this.storage.write(session).catch(() => false)) {
      this.hasStoredSession = true;
      await this.forgetSpent();
    } else if (replaced && this.hasStoredSession) {
      const { studentId, backend, expiresAt } = replaced;
      await this.storage.clear().catch(() =>
        this.spent.write({ studentId, backend, expiresAt }).catch(() => {}));
      this.hasStoredSession = false;
    }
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
      // Like Mac, a sign-in replaces the student's session only once it succeeds. Until then a sign-out
      // still needs that one to remove the device.
      const replaced = this.usableSession(studentId);
      if (!replaced) await this.clearSession();
      await this.departing.settled();
      if (!isCurrent()) return "backend-unavailable";
      const deviceInfo = await this.deviceInfo();
      if (!isCurrent()) return "backend-unavailable";

      const backend = this.http.currentRoot();
      // Saved before sending, so that quitting before the answer leaves the doubt to the next launch.
      if (replaced) await this.holdSession({ ...replaced, maybeReplaced: true });
      const response = await postAuth(this.http, backend, "login", {
        student_id: studentId,
        moodle_token: moodleToken.wstoken,
        moodle_private_token: moodleToken.privateToken,
        device_info: deviceInfo,
      }).catch(async (error: unknown) => {
        if (replaced && wasNeverSent(error)) await this.holdSession(replaced);
        throw error;
      });
      const value = await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
      if (!response.ok) {
        const refusal = value?.error === "moodle_unreachable" ? "moodle-unreachable"
          : value?.error === "moodle_verification_failed" ? "moodle-verification-failed" : undefined;
        // Any other server error may come from something in between, after the backend accepted it.
        if (replaced && (refusal || response.status < 500)) await this.holdSession(replaced);
        return isCurrent() && refusal || "backend-unavailable";
      }
      if (typeof value?.device_id !== "string" || !value.device_id) return "backend-unavailable";
      // Taken even when no longer wanted: the backend has the device now, and the sign-out or sign-in
      // waiting behind this one needs the session to remove or replace it.
      this.session = { ...parseTokenPair(value), studentId, deviceId: value.device_id, backend };
      this.signIns += 1;
      await this.saveSession(this.session, replaced);
      await this.departing.forget(this.session);
      this.scheduleRefresh(this.session);
      if (!isCurrent()) return "backend-unavailable";
    } catch {
      return "backend-unavailable";
    }
  }

  /**
   * Changes what is known of the session in use, whose tokens stay the same. A renewal due already
   * waits as after an unanswered one, since the backend may still be working on the sign-in.
   */
  private async holdSession(session: Session) {
    this.session = session;
    if (this.hasStoredSession) await this.storage.write(session).catch(() => false);
    this.scheduleRefresh(session, refreshRetryDelay);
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
      const response = await postAuth(this.http, session.backend, "refresh", { refresh_token: session.refreshToken });
      if (response.ok) {
        const tokens = parseTokenPair(await response.json());
        if (tokens.refreshToken === session.refreshToken) throw new Error("TigerDuck did not rotate its refresh token");
        this.session = { ...session, ...tokens, maybeReplaced: undefined };
        // Used again, the saved token would be answered like a revoked session's.
        await this.saveSession(this.session, session);
        this.scheduleRefresh(this.session);
        return;
      }
      if (response.status === 401) {
        const error = await response.json().catch(() => undefined);
        // Of the refusals, only this one says the session was ended. The backend also gives it for a
        // refresh token used again after its successor, which cannot be told apart from here.
        const revoked = error?.error === "session_revoked" && !session.maybeReplaced &&
          session.backend === this.http.currentRoot();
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
}
