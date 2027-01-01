import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { accountCacheKey } from "./account-cache-key";
import { maxRefreshSends, parseTokenPair, postAuth, wasNeverSent, type SessionOwner, type TokenPair } from "./backend-auth";
import type { BackendHttp } from "./backend-http";
import { finishBeforeQuit } from "./local-cache";
import { SecureStore } from "./secure-store";

// Mac's AuthTokenManager.signOutCallsWindow: an access token about to run out is renewed first.
const signOutCallsWindow = 120_000;
// The next sign-in waits for a sign-out's calls, so an unresponsive backend must not hold it long.
const signOutCallTimeout = 5_000;

/** A signed-out session kept until the backend has removed its device (Mac's `DepartingSession`). */
interface DepartingSession extends SessionOwner {
  refreshToken: string;
  refreshSends: number;
}

function isDepartingSession(value: unknown): value is DepartingSession {
  if (typeof value !== "object" || value === null) return false;
  const { studentId, backend, refreshToken, refreshSends } = value as Partial<DepartingSession>;
  return typeof studentId === "string" && !!studentId &&
    typeof backend === "string" && URL.canParse(backend) &&
    typeof refreshToken === "string" && !!refreshToken &&
    typeof refreshSends === "number" && Number.isInteger(refreshSends) && refreshSends >= 0;
}

/**
 * Removes this computer from a student's devices when they sign out. Deleting the device also ends
 * its sessions, so nothing else is sent. A session whose delete did not land stays in the OS
 * keystore, one file per student and backend, and the next launch tries again. Without a keystore
 * nothing is kept, so quitting waits for the delete instead.
 */
export class DepartingSessions {
  private readonly directory: string;
  /** The removals under way, one after another. */
  private calls: Promise<void> = Promise.resolve();

  constructor(
    profile: string,
    private readonly http: BackendHttp,
    private readonly clientDeviceId: () => Promise<string>,
  ) {
    this.directory = join(profile, "departing-sessions");
  }

  /**
   * Called before the session itself is deleted, so quitting in between still leaves the retry.
   * False when it could not be kept.
   */
  keep({ studentId, backend, refreshToken, refreshSends }: SessionOwner & TokenPair): Promise<boolean> {
    return this.save({ studentId, backend, refreshToken, refreshSends });
  }

  /** Starts the sign-out's own delete. Like Mac's `SignOutPlan`, the sign-out does not wait for it. */
  unregister({ studentId, backend, ...tokens }: SessionOwner & TokenPair, kept: boolean): void {
    const { refreshToken, refreshSends, accessToken, expiresAt } = tokens;
    this.send(() => this.unregisterAs({ studentId, backend, refreshToken, refreshSends },
      expiresAt - Date.now() > signOutCallsWindow ? accessToken : undefined, signOutCallTimeout));
    if (!kept) finishBeforeQuit(this.calls);
  }

  /**
   * At launch: sends the deletes earlier sign-outs still owe, except for the student signed in now.
   * Mac's `forgetClaimedBySignIn` drops every one owed to a backend once anybody signs in there. Here
   * an earlier student's stays, so that their device goes even where the backend did not remove it at
   * the other student's sign-in. Where it did, it refuses the token and the session is forgotten.
   */
  retry(signedIn: Promise<SessionOwner | undefined>): void {
    this.send(async () => {
      const current = await signedIn;
      for (const session of await this.kept()) {
        const claimed = session.studentId === current?.studentId && session.backend === current.backend;
        // Like Mac, a private address over plain HTTP may name another host on another network.
        const elsewhere = session.backend !== this.http.currentRoot() && session.backend.startsWith("http:");
        if (!claimed && !elsewhere) await this.unregisterAs(session);
      }
    });
  }

  private send(calls: () => Promise<void>) {
    this.calls = this.calls.then(calls)
      .catch((error: unknown) => console.error("Unable to remove a signed-out device", error));
  }

  /** A sign-in waits for this: a delete arriving after it would remove the device it just added. */
  settled(): Promise<void> {
    return this.calls;
  }

  /** The student signed in again, so the backend has the device for that account now. */
  async forget(owner: SessionOwner): Promise<boolean> {
    try {
      await this.store(owner).clear();
      return true;
    } catch (error) {
      console.error("Unable to forget a signed-out session", error);
      return false;
    }
  }

  private async unregisterAs(session: DepartingSession, accessToken?: string, timeout?: number) {
    const token = accessToken ?? await this.refresh(session, timeout);
    if (!token) return;
    if (await this.deleteDevice(session.backend, token)) await this.forget(session);
    else console.warn("TigerDuck device removal failed");
  }

  private async deleteDevice(backend: string, accessToken: string) {
    try {
      const id = await this.clientDeviceId();
      const response = await this.http.fetch(`/v4/devices/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(signOutCallTimeout),
      }, backend);
      if (response.status !== 404) {
        await response.body?.cancel();
        return response.ok;
      }
      // Any other 404 may come from something in between that never asked the backend.
      const body = await response.json() as { error?: unknown } | null;
      return body?.error === "device_not_found";
    } catch {
      return false;
    }
  }

  private async refresh(session: DepartingSession, timeout?: number): Promise<string | undefined> {
    if (session.refreshSends >= maxRefreshSends) {
      await this.forget(session);
      return undefined;
    }
    // Counted before it is sent. A session whose count cannot be saved must not be sent again later.
    const counted = await this.save({ ...session, refreshSends: session.refreshSends + 1 });
    if (!counted && !await this.forget(session)) return undefined;
    try {
      const response = await postAuth(this.http, session.backend, "refresh",
        { refresh_token: session.refreshToken }, timeout);
      if (response.ok) {
        const { accessToken, refreshToken } = parseTokenPair(await response.json());
        await this.save({ ...session, refreshToken, refreshSends: 0 });
        return accessToken;
      }
      await response.body?.cancel();
      // The session is over, and its device's access with it.
      if (response.status === 401) await this.forget(session);
      // No other refusal uses the token up.
      else if (response.status < 500) await this.save(session);
    } catch (error) {
      if (wasNeverSent(error)) await this.save(session);
    }
    return undefined;
  }

  private async kept(): Promise<DepartingSession[]> {
    const names = await readdir(this.directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const sessions = await Promise.all(names.filter((name) => name.endsWith(".json"))
      .map((name) => new SecureStore(join(this.directory, name), isDepartingSession).read()));
    return sessions.filter((session) => session !== undefined);
  }

  /** False when it could not be kept, as without a keystore. */
  private save(session: DepartingSession): Promise<boolean> {
    return this.store(session).write(session).catch((error: unknown) => {
      console.error("Unable to keep a signed-out session", error);
      return false;
    });
  }

  private store({ studentId, backend }: SessionOwner) {
    return new SecureStore(
      join(this.directory, `${accountCacheKey(JSON.stringify([backend, studentId]))}.json`), isDepartingSession);
  }
}
