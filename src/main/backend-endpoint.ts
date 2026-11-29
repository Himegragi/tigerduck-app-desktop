import { join } from "node:path";
import type { BackendEndpointRejection, BackendEndpointState } from "../shared/backend-endpoint";
import { LocalCache } from "./local-cache";
import { SecureStore } from "./secure-store";

/** The Mac app's production base (AppConstants.productionPushServerURL). */
export const productionBackendEndpoint = "https://api.tigerduck.app/v4";
export const productionBackendRoot = "https://api.tigerduck.app/";

const probeTimeout = 10_000;

export type BackendEndpointCheck =
  | { ok: true; url: string; /** https:// was switched to http:// for a private host. */ rewritten: boolean }
  | { ok: false; error: Exclude<BackendEndpointRejection, "save-failed"> }
  | { ok: false; error: "unreachable"; detail: string };

const isText = (value: unknown): value is string => typeof value === "string";

/**
 * Which TigerDuck backend the app talks to (Mac ADR 0022). A base URL names the API version in
 * its last path segment; the backend's own paths start one level up, at the base's root.
 *
 * Like the Mac app's Keychain item, the saved address is kept in the OS keystore, the same one that
 * holds the school password. Without a keystore it is kept in a file in the settings folder.
 */
export class BackendEndpoint {
  private readonly listeners = new Set<() => void>();

  private constructor(
    private readonly keystore: SecureStore<string>,
    private readonly file: LocalCache<string>,
    private readonly defaultBase: string,
    private override: string | undefined,
    private rejected: string | undefined,
  ) {}

  /** `testOrigin` is the test build's fake backend, which replaces the production default. */
  static async load(profile: string, testOrigin?: string) {
    const keystore = new SecureStore(join(profile, "backend-endpoint-keystore.json"), isText);
    const file = new LocalCache(join(profile, "backend-endpoint.json"), isText);
    const defaultBase = testOrigin ? `${testOrigin}/v4` : productionBackendEndpoint;
    let stored = await keystore.read();
    if (stored === undefined) {
      try {
        stored = (await file.read())?.data;
      } catch {
        // An unreadable file leaves the default in use; it is not rewritten until the student saves.
      }
    }
    // Like the Mac app, every read checks the stored value against the rules again, and a value
    // that fails them is shown to the student while the default is used.
    if (!stored) return new BackendEndpoint(keystore, file, defaultBase, undefined, undefined);
    return isAllowed(URL.parse(stored))
      ? new BackendEndpoint(keystore, file, defaultBase, stored, undefined)
      : new BackendEndpoint(keystore, file, defaultBase, undefined, stored);
  }

  state(): BackendEndpointState {
    return { effective: this.effective(), saved: this.override ?? null, rejected: this.rejected ?? null };
  }

  /** Where the backend's paths, such as `/v4/sync`, resolve. */
  root(): string {
    return rootOf(new URL(this.effective()));
  }

  /** The default backend's root, for the few links the Mac app always takes from TigerDuck's own server. */
  defaultRoot(): string {
    return rootOf(new URL(this.defaultBase));
  }

  /** Mac's AuthTokenManager.isSameBackend against the endpoint in use; `null` names the default. */
  isInUse(base: string | null): boolean {
    return serverKey(new URL(base ?? this.defaultBase)) === serverKey(new URL(this.effective()));
  }

  /** Mac's DebugEndpointStore.check: the endpoint must pass the rules and answer as TigerDuck. */
  async check(value: string): Promise<BackendEndpointCheck> {
    const submitted = value.trim();
    const parsed = URL.parse(submitted);
    if (!submitted || !parsed?.hostname) return { ok: false, error: "malformed" };
    const url = normalize(parsed);
    if (!isAllowed(url)) return { ok: false, error: "insecure" };

    const probe = await probeTigerDuck(url);
    if (probe !== "ok") return probe;
    return { ok: true, url: url.href, rewritten: submitted.toLowerCase().startsWith("https://") && url.protocol === "http:" };
  }

  /**
   * Stores a checked endpoint, or clears it with `null`, and tells the listeners. Returns false when
   * nothing could be written, which leaves the endpoint in use unchanged.
   */
  async store(base: string | null): Promise<boolean> {
    try {
      if (base === null) {
        await Promise.all([this.keystore.clear(), this.file.clear()]);
      } else if (await this.keystore.write(base)) {
        await this.file.clear();
      } else {
        await this.file.write(base);
        await this.keystore.clear();
      }
    } catch {
      return false;
    }
    this.override = base ?? undefined;
    this.rejected = undefined;
    for (const listener of this.listeners) listener();
    return true;
  }

  /** Mac's endpointDidChange: runs after the stored endpoint changes. */
  onChange(listener: () => void) {
    this.listeners.add(listener);
  }

  private effective() {
    return this.override ?? this.defaultBase;
  }
}

/**
 * Mac's isSameBackend: a base spelled with or without a trailing slash, with its scheme and host in
 * either case, or for `/v3` instead of `/v4`, names the same server.
 */
function serverKey(base: URL) {
  const segments = pathSegments(base);
  if (segments.at(-1) === "v3") segments[segments.length - 1] = "v4";
  return [base.protocol, base.hostname, base.port, segments.join("/"), base.search].join(" ");
}

function pathSegments(base: URL) {
  return base.pathname.split("/").filter(Boolean);
}

/** Drops the base's last path segment, as the Mac health check does. */
function rootOf(base: URL) {
  const segments = pathSegments(base).slice(0, -1);
  return `${base.origin}/${segments.map((segment) => `${segment}/`).join("")}`;
}

/** Mac's PushServerConfig.isOverrideAllowed: HTTPS everywhere, HTTP only on private or loopback hosts. */
function isAllowed(url: URL | null): url is URL {
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.hostname) return false;
  if (url.port && Number(url.port) < 1) return false;
  return url.protocol === "https:" || isPrivateOrLoopbackHost(url.hostname);
}

/** Mac's PushServerConfig.normalize: a private host is reached over HTTP, which fixes the common LAN typo. */
function normalize(url: URL): URL {
  if (url.protocol !== "https:" || !isPrivateOrLoopbackHost(url.hostname)) return url;
  const rewritten = new URL(url);
  rewritten.protocol = "http:";
  return rewritten;
}

/**
 * Mac's PushServerConfig.isPrivateOrLoopbackHost: `localhost` and `*.localhost`, IPv4 loopback,
 * RFC 1918 and link-local, IPv6 `::1`, `fc00::/7` and `fe80::/10`, and IPv4-mapped or -compatible
 * IPv6 judged by their IPv4 address. CGNAT 100.64/10 and `*.local` names are not private.
 */
function isPrivateOrLoopbackHost(hostname: string) {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.startsWith("[") && host.endsWith("]")) return isPrivateIPv6(host.slice(1, -1));
  const octets = parseIPv4(host);
  return octets !== undefined && isPrivateIPv4(octets);
}

function isPrivateIPv4([first, second]: number[]) {
  return first === 10 || first === 127 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) || (first === 169 && second === 254);
}

/** Strict dotted quad: four decimal octets with no leading zeros. */
function parseIPv4(host: string) {
  const parts = host.split(".");
  if (parts.length !== 4) return undefined;
  const octets = parts.map(Number);
  return parts.every((part, index) => String(octets[index]) === part && octets[index] <= 255) ? octets : undefined;
}

function isPrivateIPv6(host: string) {
  const bytes = parseIPv6(host);
  if (!bytes) return false;
  if (bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return true;
  if (bytes.slice(0, 10).every((byte) => byte === 0) &&
      ((bytes[10] === 0xff && bytes[11] === 0xff) || (bytes[10] === 0 && bytes[11] === 0))) {
    return isPrivateIPv4(bytes.slice(12));
  }
  return (bytes[0] & 0xfe) === 0xfc || (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80);
}

/** Parses the WHATWG serialisation of an IPv6 host: hex groups, at most one `::`. */
function parseIPv6(host: string): number[] | undefined {
  const [head, tail, ...rest] = host.split("::");
  if (rest.length > 0) return undefined;
  const groups = (part: string | undefined) => part ? part.split(":").map((group) => parseInt(group, 16)) : [];
  const front = groups(head);
  const back = groups(tail);
  const missing = 8 - front.length - back.length;
  if (missing < 0 || (tail === undefined && missing !== 0)) return undefined;
  const all = [...front, ...Array<number>(missing).fill(0), ...back];
  if (all.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) return undefined;
  return all.flatMap((group) => [group >> 8, group & 0xff]);
}

/** The base with its last path segment replaced by `name`, as the Mac health check builds it. */
function metaUrl(base: URL, name: string) {
  const segments = pathSegments(base).slice(0, -1);
  return new URL(`/${[...segments, name].join("/")}`, base.origin);
}

/** Mac's EndpointHealthCheck.probe: `/health` says ok and `/version` names an API v4 path. */
async function probeTigerDuck(base: URL): Promise<"ok" | Exclude<BackendEndpointCheck, { ok: true }>> {
  try {
    const health = await metaJson(metaUrl(base, "health"));
    if (!hasString(health, "status") || health.status.toLowerCase() !== "ok") return { ok: false, error: "not-backend" };
    const version = await metaJson(metaUrl(base, "version"));
    if (!hasString(version, "api_v4_base_path") || !version.api_v4_base_path) return { ok: false, error: "not-backend" };
    return "ok";
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    return { ok: false, error: "unreachable", detail: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** The JSON body of a 200 answer; anything else counts as "not TigerDuck", a failed request throws. */
async function metaJson(url: URL): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(probeTimeout) });
  if (response.status !== 200) {
    await response.body?.cancel();
    return undefined;
  }
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function hasString<K extends string>(value: unknown, key: K): value is Record<K, string> {
  return typeof value === "object" && value !== null && key in value &&
    typeof (value as Record<K, unknown>)[key] === "string";
}
