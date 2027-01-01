import { X509Certificate } from "node:crypto";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

declare const TIGERDUCK_TEST_BUILD: boolean;

function loopbackOrigin(value: string | undefined, setting: string): string | undefined {
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol) ||
      !["127.0.0.1", "[::1]"].includes(url.hostname) || !url.port || value !== url.origin) {
    throw new Error(`${setting} must be an HTTP or HTTPS loopback origin with an explicit port`);
  }
  return url.origin;
}

export function readTestNetworkEndpoints() {
  if (TIGERDUCK_TEST_BUILD) {
    return {
      backend: loopbackOrigin(process.env.TIGERDUCK_TEST_BACKEND_ORIGIN, "TIGERDUCK_TEST_BACKEND_ORIGIN"),
      school: loopbackOrigin(process.env.TIGERDUCK_TEST_SCHOOL_ORIGIN, "TIGERDUCK_TEST_SCHOOL_ORIGIN"),
    };
  }
  return {};
}

/**
 * Lets a test build reach HTTPS fake servers: their certificates come from a test-only
 * authority, which joins the system authorities for every main-process connection.
 * Production builds keep only the system authorities.
 */
export function trustTestCertificateAuthority() {
  if (TIGERDUCK_TEST_BUILD) {
    const authority = process.env.TIGERDUCK_TEST_TLS_AUTHORITY;
    if (authority === undefined) return;
    if (!new X509Certificate(authority).ca) {
      throw new Error("TIGERDUCK_TEST_TLS_AUTHORITY must be a certificate authority");
    }
    setDefaultCACertificates([...getCACertificates("default"), authority]);
  }
}

export function schoolSourceUrl(value: string, testSchoolOrigin?: string): string | undefined {
  const source = URL.parse(value);
  if (!source || !["https:", "http:"].includes(source.protocol) || source.username || source.password ||
      (source.hostname !== "ntust.edu.tw" && !source.hostname.endsWith(".ntust.edu.tw"))) {
    return undefined;
  }
  if (!testSchoolOrigin) return source.href;

  const localSource = new URL(testSchoolOrigin);
  localSource.pathname = source.pathname;
  localSource.search = source.search;
  localSource.hash = source.hash;
  return localSource.href;
}
