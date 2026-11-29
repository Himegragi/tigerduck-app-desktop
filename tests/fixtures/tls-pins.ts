import { createHash, sign, X509Certificate, type KeyObject } from "node:crypto";

/** Where the TigerDuck server publishes the signed pin document. */
export const pinDocumentPath = "/.well-known/tigerduck/tls-pins.json";

/** The key id a test build accepts for the test signing key. */
export const testPinKeyId = "td-pins-test";

/** A pin as the pin document lists it: base64 SHA-256 of the certificate's SubjectPublicKeyInfo. */
export function spkiPin(certificate: string): string {
  const spki = new X509Certificate(certificate).publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256").update(spki).digest("base64");
}

export interface PinSetEntry {
  id: string;
  domains: { name: string; include_subdomains: boolean }[];
  pins: string[];
  expires_at?: string;
}

const day = 24 * 60 * 60_000;
let lastSerial = 0;

/**
 * Signs a pin document the way the TigerDuck server does: Ed25519 over the exact payload bytes,
 * both base64url without padding, inside a compact JSON envelope.
 */
export function signPinDocument(privateKey: KeyObject, {
  pinSets, promptRoots = [], serial, expiresAt = new Date(Date.now() + 30 * day), keyId = testPinKeyId,
}: {
  pinSets: PinSetEntry[];
  promptRoots?: string[];
  serial?: number;
  expiresAt?: Date;
  keyId?: string;
}): string {
  // Newer than the built-in table, and newer than any document this worker signed before.
  lastSerial = serial ?? Math.max(lastSerial + 1, Math.floor(Date.now() / 1000));
  const iso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");
  const payload = Buffer.from(JSON.stringify({
    format: 1,
    serial: lastSerial,
    issued_at: iso(new Date()),
    expires_at: iso(expiresAt),
    pin_sets: pinSets.map((set) => ({ expires_at: iso(new Date(Date.now() + 365 * day)), ...set })),
    prompt_roots: promptRoots,
  }));
  return JSON.stringify({
    format: 1,
    key_id: keyId,
    payload: payload.toString("base64url"),
    signature: sign(null, payload, privateKey).toString("base64url"),
  });
}

/** The NTUST pin set pinned to `pins`, as the server lists it. */
export function ntustPins(...pins: string[]): PinSetEntry {
  return { id: "ntust", domains: [{ name: "ntust.edu.tw", include_subdomains: true }], pins };
}
