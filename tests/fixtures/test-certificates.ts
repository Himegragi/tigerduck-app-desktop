import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { isIP } from "node:net";

// Node can read X.509 certificates but cannot write them, so tests encode the few
// DER structures a TLS server certificate needs.

function der(tag: number, content: Buffer): Buffer {
  const length = content.length;
  if (length < 0x80) return Buffer.concat([Buffer.from([tag, length]), content]);
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return Buffer.concat([Buffer.from([tag, 0x80 | bytes.length, ...bytes]), content]);
}

const sequence = (...items: Buffer[]) => der(0x30, Buffer.concat(items));
const set = (...items: Buffer[]) => der(0x31, Buffer.concat(items));
const explicit = (tag: number, content: Buffer) => der(0xa0 | tag, content);
const octets = (content: Buffer) => der(0x04, content);
const bits = (content: Buffer, unused = 0) => der(0x03, Buffer.concat([Buffer.from([unused]), content]));
const utf8 = (text: string) => der(0x0c, Buffer.from(text, "utf8"));
const yes = der(0x01, Buffer.from([0xff]));

/** A non-negative integer in its shortest DER form. */
function integer(value: Buffer): Buffer {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0) start += 1;
  const digits = value.subarray(start);
  return der(0x02, digits[0] & 0x80 ? Buffer.concat([Buffer.from([0]), digits]) : digits);
}

function oid(value: string): Buffer {
  const [first, second, ...rest] = value.split(".").map(Number);
  const bytes = [first * 40 + second];
  for (const arc of rest) {
    const groups = [arc & 0x7f];
    for (let high = arc >> 7; high > 0; high >>= 7) groups.unshift(0x80 | (high & 0x7f));
    bytes.push(...groups);
  }
  return der(0x06, Buffer.from(bytes));
}

function time(date: Date): Buffer {
  const text = date.toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z";
  // RFC 5280 requires UTCTime through 2049.
  return date.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(text.slice(2))) : der(0x18, Buffer.from(text));
}

const name = (commonName: string) => sequence(set(sequence(oid("2.5.4.3"), utf8(commonName))));

function extension(id: string, value: Buffer, critical = false) {
  return sequence(oid(id), ...(critical ? [yes] : []), octets(value));
}

function alternativeName(host: string) {
  if (isIP(host) === 4) return der(0x87, Buffer.from(host.split(".").map(Number)));
  return der(0x82, Buffer.from(host, "ascii"));
}

function pem(certificate: Buffer) {
  const lines = certificate.toString("base64").match(/.{1,64}/g) ?? [];
  return ["-----BEGIN CERTIFICATE-----", ...lines, "-----END CERTIFICATE-----", ""].join("\n");
}

export interface TestCertificate {
  /** PEM certificate. */
  certificate: string;
  /** PEM PKCS #8 private key. */
  key: string;
  /** Signs certificates issued by this one; only certificate authorities issue others. */
  privateKey: KeyObject;
  subject: string;
  keyIdentifier: Buffer;
}

/**
 * Issues an ECDSA P-256 certificate. Without `issuer` it is self-signed. A certificate
 * authority can issue others; a server certificate names the `hosts` it serves.
 */
export function issueTestCertificate({ subject, issuer, authority = false, hosts = [], validDays = 30 }: {
  subject: string;
  issuer?: TestCertificate;
  authority?: boolean;
  hosts?: string[];
  validDays?: number;
}): TestCertificate {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKeyInfo = publicKey.export({ type: "spki", format: "der" });
  const keyIdentifier = createHash("sha1").update(publicKeyInfo).digest();
  const serial = randomBytes(16);
  const signatureAlgorithm = sequence(oid("1.2.840.10045.4.3.2"));
  const now = Date.now();
  const extensions = [
    extension("2.5.29.19", authority ? sequence(yes) : sequence(), true),
    // digitalSignature, plus keyCertSign and cRLSign for an authority.
    extension("2.5.29.15", authority ? bits(Buffer.from([0x86]), 1) : bits(Buffer.from([0x80]), 7), true),
    extension("2.5.29.14", octets(keyIdentifier)),
  ];
  if (issuer) extensions.push(extension("2.5.29.35", sequence(der(0x80, issuer.keyIdentifier))));
  if (!authority) extensions.push(extension("2.5.29.37", sequence(oid("1.3.6.1.5.5.7.3.1"))));
  if (hosts.length) extensions.push(extension("2.5.29.17", sequence(...hosts.map(alternativeName))));
  const body = sequence(
    explicit(0, integer(Buffer.from([2]))),
    integer(serial),
    signatureAlgorithm,
    name(issuer?.subject ?? subject),
    sequence(time(new Date(now - 60 * 60_000)), time(new Date(now + validDays * 24 * 60 * 60_000))),
    name(subject),
    publicKeyInfo,
    explicit(3, sequence(...extensions)),
  );
  const signature = sign("sha256", body, issuer?.privateKey ?? privateKey);
  return {
    certificate: pem(sequence(body, signatureAlgorithm, bits(signature))),
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    privateKey,
    subject,
    keyIdentifier,
  };
}
