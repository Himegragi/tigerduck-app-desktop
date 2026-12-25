import type { BackendHttp } from "./backend-http";

/** How often one refresh token may go out without a known answer (Mac's `UnconfirmedRefreshSends`). */
export const maxRefreshSends = 2;

// Failures that happen before a connection exists, so the server never saw the request.
const undeliveredCodes = new Set([
  "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "EHOSTDOWN", "EHOSTUNREACH", "ENETDOWN", "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function wasNeverSent(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && typeof error.code === "string" && undeliveredCodes.has(error.code)) return true;
  return wasNeverSent(error.cause);
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  refreshSends: number;
}

/** Whose session it is, and the root of the backend that issued its tokens. They only go back there. */
export interface SessionOwner {
  studentId: string;
  backend: string;
}

export function parseTokenPair(value: Record<string, unknown>): TokenPair {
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

export function postAuth(
  http: BackendHttp, backend: string, operation: "login" | "refresh", body: object, timeout = 15_000,
) {
  return http.fetch(`/v4/auth/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  }, backend);
}
