import type { BackendSession } from "../backend-session";
import { isRecord } from "../timetable/course-selection";

export class TigerSyncError extends Error {
  constructor(readonly status: number, readonly code: unknown) {
    super("TigerSync request failed");
  }
}

export interface SyncAccount {
  studentId: string;
  signal: AbortSignal;
}

export interface SyncChange {
  entity_type: string;
  operation: string;
  payload: unknown;
}

export function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export class TigerSyncClient {
  constructor(
    private readonly backend: BackendSession,
    private readonly origin = "https://api.tigerduck.app",
  ) {}

  async request(
    account: SyncAccount, path: string | ((clientDeviceId: string) => string),
    options?: { method: "PATCH" | "POST" | "PUT" | "DELETE"; body?: () => object },
  ): Promise<Record<string, unknown>> {
    let authorization = await this.backend.getAuthorization();
    for (let attempt = 0; attempt < 2; attempt++) {
      account.signal.throwIfAborted();
      if (authorization?.studentId !== account.studentId) throw new Error("TigerDuck authorization unavailable");
      const endpoint = typeof path === "function" ? path(authorization.clientDeviceId) : path;
      const response = await fetch(new URL("/v4" + endpoint, this.origin), {
        method: options?.method,
        headers: {
          authorization: `Bearer ${authorization.accessToken}`,
          "content-type": "application/json",
        },
        body: options?.body && JSON.stringify(options.body()),
        redirect: "error",
        signal: AbortSignal.any([account.signal, AbortSignal.timeout(8_000)]),
      });
      const value: unknown = response.status === 204 ? {} : await response.json().catch(() => undefined);
      account.signal.throwIfAborted();
      if (response.ok && isRecord(value)) return value;
      const error = new TigerSyncError(response.status, isRecord(value) ? value.error : undefined);
      if (response.status !== 401 || error.code !== "invalid_access_token" || attempt !== 0) throw error;
      await this.backend.refreshAuthorization(authorization.accessToken, account);
      authorization = await this.backend.getAuthorization();
    }
    throw new Error("TigerDuck authorization unavailable");
  }

  async pull(
    account: SyncAccount, since: number | undefined,
    needsSnapshot: (change: SyncChange) => boolean,
  ): Promise<{ revision: number; snapshot?: Record<string, unknown> }> {
    if (since !== undefined) {
      const { revision } = await this.request(account, "/sync/revision");
      if (!isRevision(revision)) throw new Error("Invalid TigerSync revision");
      if (revision === since) return { revision };
      if (revision > since) {
        try {
          return await this.readChanges(account, since, needsSnapshot);
        } catch (error) {
          if (!(error instanceof TigerSyncError && error.status === 409 && error.code === "sync_revision_expired")) {
            throw error;
          }
        }
      }
    }
    const snapshot = await this.request(account, "/sync/full");
    if (!isRevision(snapshot.current_revision)) throw new Error("Invalid TigerSync snapshot");
    return { revision: snapshot.current_revision, snapshot };
  }

  private async readChanges(
    account: SyncAccount, revision: number, needsSnapshot: (change: SyncChange) => boolean,
  ) {
    let full = false;
    while (true) {
      const page = await this.request(account, `/sync?since_revision=${revision}&limit=100`);
      const { returned_until_revision: next, has_more: more, changes } = page;
      if (!isRevision(next) || next < revision || typeof more !== "boolean" || (more && next === revision) ||
          !Array.isArray(changes)) throw new Error("Invalid TigerSync change page");
      for (const change of changes as unknown[]) {
        if (!isRecord(change) || typeof change.entity_type !== "string" || typeof change.operation !== "string") {
          throw new Error("Invalid TigerSync change");
        }
        full ||= needsSnapshot({ entity_type: change.entity_type, operation: change.operation, payload: change.payload });
      }
      revision = next;
      if (!more) break;
    }
    // Course entries in the v4 feed contain keys or changed-field names, not the updated rows.
    return full ? this.pull(account, undefined, needsSnapshot) : { revision };
  }
}

export function editAge(editedAt: string) {
  return Math.max(0, Date.now() - Date.parse(editedAt));
}
