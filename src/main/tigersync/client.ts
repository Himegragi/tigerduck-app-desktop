import { isUtf8 } from "node:buffer";
import type { BackendHttp } from "../backend-http";
import type { BackendSession } from "../backend-session";
import { isNetworkUnavailable } from "../network-unavailable";
import { isRecord } from "../timetable/course-selection";
import { isTransientHttpStatus, type TransientReads } from "../transient-reads";
import { noteSyncAnswerRead, type SyncApplyFailureCode } from "./sync-apply-report";

export class TigerSyncError extends Error {
  constructor(
    readonly status: number, readonly code: unknown, readonly snippet = "",
    /** The parsed JSON object body, when the server sent one. A 409 conflict carries the newer copy here. */
    readonly body?: Record<string, unknown>,
  ) {
    super("TigerSync request failed");
  }
}

async function serverError(response: Response) {
  const bytes = await response.bytes().catch(() => new Uint8Array());
  // Match BackendClient's 512-byte preview, including an empty string for a split UTF-8 character.
  const prefix = bytes.subarray(0, 512);
  const snippet = isUtf8(prefix) ? new TextDecoder().decode(prefix) : "";
  let code: unknown;
  let body: Record<string, unknown> | undefined;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (isRecord(value)) {
      code = value.error;
      body = value;
    }
  } catch {
    // Plain text errors still have a status and a preview.
  }
  return new TigerSyncError(response.status, code, snippet, body);
}

/** A sync answer arrived but cannot be understood (Mac's `PushAPIError.decodingFailed`). */
export class TigerSyncDecodeError extends Error {
  constructor(message = "Invalid TigerSync response") {
    super(message);
  }
}

/** Decoder error codes: zlib (gzip, deflate) `Z_…`, Brotli `ERR__ERROR_…`, zstd `ZSTD_error_…`. */
const decompressionErrorCode = /^(?:Z_|ERR__ERROR_|ZSTD_error_)/;

/** A body that arrived whole but whose `content-encoding` could not be decoded. */
function isCompressedBodyError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && isRecord(current); depth++) {
    if (typeof current.code === "string" && decompressionErrorCode.test(current.code)) return true;
    current = current.cause;
  }
  return false;
}

/** No TigerDuck session exists for the signed-in student (Mac's `PushAPIError.notSignedIn`). */
export class TigerSyncNotSignedIn extends Error {
  constructor() {
    super("TigerDuck authorization unavailable");
  }
}

/**
 * No complete HTTP response arrived from TigerSync (lost connection, timeout, or truncated
 * body). The original failure stays as `cause`, so `isNetworkUnavailable` still classifies it.
 */
export class TigerSyncTransportError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** Diagnostic text for a failed TigerSync request, in the spirit of Mac's `PushAPIError` descriptions. */
export function describeSyncError(error: unknown) {
  if (error instanceof TigerSyncError) {
    return `TigerSync server returned HTTP ${error.status}${typeof error.code === "string" ? `: ${error.code}` : ""}`;
  }
  return error instanceof Error ? error.message : String(error);
}

export interface SyncAccount {
  studentId: string;
  signal: AbortSignal;
  isCurrent(): boolean;
}

export function checkSyncAccount(account: SyncAccount) {
  account.signal.throwIfAborted();
  if (!account.isCurrent()) throw new Error("School session changed");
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
  // Course data and assignment marks reconcile independently against the same full read for a pass.
  private readonly fullReads = new WeakMap<SyncAccount, Promise<Record<string, unknown>>>();

  constructor(
    private readonly backend: BackendSession,
    private readonly http: BackendHttp,
    private readonly reads: TransientReads,
  ) {}

  async request(
    account: SyncAccount, path: string | ((clientDeviceId: string) => string),
    options?: { method: "PATCH" | "POST" | "PUT" | "DELETE"; body?: () => object },
  ): Promise<Record<string, unknown>> {
    return (await this.send(account, path, options)).value;
  }

  async endPenPal(account: SyncAccount, pairingId: string) {
    const path = `/pen-pals/${encodeURIComponent(pairingId)}`;
    try {
      const answer = await this.send(account, path, { method: "DELETE" });
      if (answer.status !== 204) throw new TigerSyncDecodeError("Unconfirmed pen pal removal");
    } catch (error) {
      // v4 responds 204 even when already ended. Mac also accepts this specific refusal.
      if (error instanceof TigerSyncError && error.status === 404 && error.code === "pen_pal_not_found") return;
      throw error;
    }
  }

  /**
   * A transient-retried GET with ETag revalidation, for read-only backend collections (pen pals,
   * #216). Returns `undefined` when the server answers 304 to `etag`, else the record and the
   * response ETag. Failures keep `TigerSyncError` codes so callers can tell refusals apart.
   */
  async get(account: SyncAccount, path: string, etag?: string):
    Promise<{ value: Record<string, unknown>; etag?: string } | undefined> {
    const answer = await this.reads.run(async () => {
      const result = await this.send(account, path, { method: "GET", etag });
      return result.status === 304 ? undefined : result;
    }, {
      signal: account.signal,
      isTransient: (error) => error instanceof TigerSyncError
        ? isTransientHttpStatus(error.status) : isNetworkUnavailable(error),
    });
    checkSyncAccount(account);
    return answer;
  }

  private async send(
    account: SyncAccount, path: string | ((clientDeviceId: string) => string),
    options?: { method: "PATCH" | "POST" | "PUT" | "DELETE" | "GET"; body?: () => object; etag?: string },
  ): Promise<{ status: number; value: Record<string, unknown>; etag?: string }> {
    checkSyncAccount(account);
    let authorization = await this.backend.getAuthorization();
    for (let attempt = 0; attempt < 2; attempt++) {
      checkSyncAccount(account);
      if (authorization?.studentId !== account.studentId) throw new TigerSyncNotSignedIn();
      const endpoint = typeof path === "function" ? path(authorization.clientDeviceId) : path;
      const body = options?.body && JSON.stringify(options.body());
      let response: Response;
      try {
        response = await this.http.fetch("/v4" + endpoint, {
          method: options?.method,
          headers: {
            authorization: `Bearer ${authorization.accessToken}`,
            "content-type": "application/json",
            ...(options?.etag ? { "if-none-match": options.etag } : {}),
          },
          body,
          redirect: "manual",
          signal: AbortSignal.any([account.signal, AbortSignal.timeout(8_000)]),
        }, authorization.backend);
      } catch (error) {
        checkSyncAccount(account);
        throw new TigerSyncTransportError(error);
      }
      if (!account.isCurrent()) void response.body?.cancel().catch(() => {});
      checkSyncAccount(account);
      if (response.status === 304) {
        await response.body?.cancel().catch(() => {});
        checkSyncAccount(account);
        return { status: 304, value: {}, etag: response.headers.get("etag") ?? undefined };
      }
      if (response.ok) {
        // A truncated response is a transport failure. A complete body that cannot be
        // decoded is a bad answer. Keep that distinction when deciding whether to retry a read.
        const value: unknown = response.status === 204 ? {} : await response.json().catch((error: unknown) => {
          if (error instanceof SyntaxError) return undefined;
          checkSyncAccount(account);
          if (isCompressedBodyError(error)) throw new TigerSyncDecodeError();
          throw new TigerSyncTransportError(error);
        });
        checkSyncAccount(account);
        if (isRecord(value)) return { status: response.status, value, etag: response.headers.get("etag") ?? undefined };
        throw new TigerSyncDecodeError();
      }
      const error = await serverError(response);
      checkSyncAccount(account);
      const revoked = error.code === "session_revoked";
      if (response.status !== 401 || (!revoked && error.code !== "invalid_access_token") || attempt !== 0) throw error;
      const rejected = authorization.accessToken;
      if (revoked) await this.backend.confirmRevocation(rejected);
      else await this.backend.refreshAuthorization(rejected, account);
      checkSyncAccount(account);
      authorization = await this.backend.getAuthorization();
      // Only a new token is worth sending again after a revoked answer.
      if (revoked && (!authorization || authorization.accessToken === rejected)) throw error;
    }
    throw new Error("TigerDuck authorization unavailable");
  }

  async pull(
    account: SyncAccount, since: number | undefined,
    needsSnapshot: (change: SyncChange) => boolean,
  ): Promise<{ revision: number; snapshot?: Record<string, unknown> }> {
    if (since !== undefined) {
      const { revision } = await this.request(account, "/sync/revision");
      checkSyncAccount(account);
      if (!isRevision(revision)) throw new TigerSyncDecodeError("Invalid TigerSync revision");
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
    const snapshot = await this.readFull(account);
    checkSyncAccount(account);
    if (!isRevision(snapshot.current_revision)) {
      throw new TigerSyncDecodeError("Invalid TigerSync snapshot");
    }
    return { revision: snapshot.current_revision, snapshot };
  }

  private readFull(account: SyncAccount) {
    let full = this.fullReads.get(account);
    if (!full) {
      full = this.reads.run(() => this.request(account, "/sync/full"), {
        signal: account.signal,
        isTransient: (error) => error instanceof TigerSyncError
          ? isTransientHttpStatus(error.status) : isNetworkUnavailable(error),
      }).then((snapshot) => {
        // Only the settled read counts: a transient retry that recovered is one answer,
        // and a lost response is none, so neither may be reported per attempt.
        noteSyncAnswerRead(account);
        return snapshot;
      });
      this.fullReads.set(account, full);
    }
    return full;
  }

  async pullForConflict(
    account: SyncAccount, since: number | undefined,
    needsSnapshot: (change: SyncChange) => boolean, checkConflict: boolean,
  ) {
    const pull = await this.pull(account, since, needsSnapshot);
    checkSyncAccount(account);
    return checkConflict && !pull.snapshot ? this.pull(account, undefined, needsSnapshot) : pull;
  }

  /** Reports whether this device applied the sync answer it read; the body carries no sync data. */
  async reportApplied(account: SyncAccount, failure: SyncApplyFailureCode | null) {
    await this.request(account, "/sync/applied", {
      method: "POST",
      body: () => failure ? { result: "failed", code: failure } : { result: "applied", code: undefined },
    });
  }

  private async readChanges(
    account: SyncAccount, revision: number, needsSnapshot: (change: SyncChange) => boolean,
  ) {
    let full = false;
    while (true) {
      const page = await this.request(account, `/sync?since_revision=${revision}&limit=100`);
      checkSyncAccount(account);
      const { returned_until_revision: next, has_more: more, changes } = page;
      if (!isRevision(next) || next < revision || typeof more !== "boolean" || (more && next === revision) ||
          !Array.isArray(changes)) throw new TigerSyncDecodeError("Invalid TigerSync change page");
      for (const change of changes as unknown[]) {
        if (!isRecord(change) || typeof change.entity_type !== "string" || typeof change.operation !== "string") {
          throw new TigerSyncDecodeError("Invalid TigerSync change");
        }
        full ||= needsSnapshot({ entity_type: change.entity_type, operation: change.operation, payload: change.payload });
      }
      noteSyncAnswerRead(account);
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
