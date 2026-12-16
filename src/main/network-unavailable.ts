const connectionErrorCodes = new Set([
  "EAI_AGAIN", "ENOTFOUND",
  "ECONNABORTED", "ECONNREFUSED", "ECONNRESET",
  "EHOSTDOWN", "EHOSTUNREACH", "ENETDOWN", "ENETUNREACH", "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);

/** A request failed at the transport layer before a complete HTTP response arrived. */
export class TransportError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** Classify Node fetch connectivity failures without conflating them with HTTP errors. */
export function isNetworkUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof TransportError) return true;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  if ("code" in error && typeof error.code === "string" && connectionErrorCodes.has(error.code)) {
    return true;
  }
  return isNetworkUnavailable(error.cause);
}
