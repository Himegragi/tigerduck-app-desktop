import { createHash, createPublicKey, verify, X509Certificate, type KeyObject } from "node:crypto";
import { join } from "node:path";
import { TLSSocket, type DetailedPeerCertificate } from "node:tls";
import { Agent, buildConnector, type Dispatcher } from "undici";
import type { TlsCertificateSummary, TlsPinPrompt } from "../../shared/tls-pins";
import { LocalCache } from "../local-cache";

declare const TIGERDUCK_TEST_BUILD: boolean;

// The Mac app's TLS pinning (tigerduck-app docs/decisions/0025-remote-tls-pins.md): school hosts
// must serve a chain containing one of their set's keys. The TigerDuck server stays unpinned,
// because its CDN rotates certificate authorities. A document the server signs can replace the
// built-in sets; the signature, not TLS, vouches for it.

/** Where the TigerDuck server publishes the signed pin document. It ignores any other API base. */
export const pinDocumentPath = "/.well-known/tigerduck/tls-pins.json";
export const productionPinDocumentUrl = new URL(pinDocumentPath, "https://api.tigerduck.app");

const documentInterval = 6 * 60 * 60_000;
const refreshRetryDelay = 30_000;

interface PinSet {
  id: string;
  domains: { name: string; includeSubdomains: boolean }[];
  pins: Set<string>;
  expiresAt: number;
}

/** The serial of the first production document. A document must be newer to replace these sets. */
const baselineSerial = 1792888799;

const builtInSets: PinSet[] = [
  // TWCA Secure SSL CA and TWCA SSL CA, the two intermediates NTUST certificates come from,
  // and their roots, TWCA Global Root CA and TWCA CYBER Root CA.
  {
    id: "ntust",
    domains: [{ name: "ntust.edu.tw", includeSubdomains: true }],
    pins: new Set([
      "9VZ7Yd685RTXsE6rL/puuMbnejYaXwaZasGL7c+Uolc=",
      "BxOmElsPeD54MBOb5h+TPNJnBlsAk6spRc/wLnko0cc=",
      "xES1tmzl1x4bXkDyc4XJXL/SSgW1b3DKwJkvD1DDN5w=",
      "BmALlMAxi7aWfwx3h8yKEDKhecTpXjxXYLMuKQ9/7Js=",
    ]),
    expiresAt: Date.parse("2027-08-18T00:00:00Z"),
  },
  // Sectigo DV E36 and Sectigo's roots E46 and R46.
  {
    id: "library",
    domains: [{ name: "api.lib.ntust.edu.tw", includeSubdomains: true }],
    pins: new Set([
      "ZSagvDzjltLkewXEBuDxIzpW/dpVw1Juvvmd0hhkzdY=",
      "sLVjNUaFYfW7n6EtgBeEpjOlcnBdNPMrZDRF36iwBdE=",
      "Douxi77vs4G+Ib/BogbTFymEYq0QSFXwSgVCaZcI09Q=",
    ]),
    expiresAt: Date.parse("2027-05-04T00:00:00Z"),
  },
  // ISRG's four roots, X1, X2, Root YR and Root YE: clubs.ntust.edu.tw serves Let's Encrypt.
  {
    id: "clubs",
    domains: [{ name: "clubs.ntust.edu.tw", includeSubdomains: false }],
    pins: new Set([
      "C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=",
      "diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI=",
      "fk6IOKit1ild5647BH06ujSIq5XbCgqlbYl6ANhhi88=",
      "sCkq5UWXjg+7mKu9lMhhYF5bGLsy7VI/UNW3tccdR7w=",
    ]),
    expiresAt: Date.parse("2027-07-21T00:00:00Z"),
  },
];

/** Ed25519 keys that may sign the pin document, by key id: base64 of the 32 raw bytes. */
function signingKeys(): Map<string, KeyObject> {
  const ed25519 = (raw: string) =>
    createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(raw, "base64").toString("base64url") }, format: "jwk" });
  const keys = new Map([
    // td-pins-2026a signs on the server; td-pins-2026b is the standby kept offline.
    ["td-pins-2026a", ed25519("aTiq15fBtq+AuQt/+/DmJbRP7p0yge4psbaqrxf/sYc=")],
    ["td-pins-2026b", ed25519("bzAyG2WrY+A1T/E2D4IGH6YH+r7zOtC5cnuvd3j3WSo=")],
  ]);
  if (TIGERDUCK_TEST_BUILD) {
    const testKey = process.env.TIGERDUCK_TEST_TLS_PIN_KEY;
    if (testKey !== undefined) keys.set("td-pins-test", ed25519(testKey));
  }
  return keys;
}

interface PinDocument {
  serial: number;
  expiresAt: number;
  pinSets: PinSet[];
  promptRoots: Set<string>;
  /** The signed bytes; documents with the same serial must carry the same ones. */
  payload: string;
  envelope: string;
}

const isoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function date(value: unknown): number {
  if (typeof value !== "string" || !isoDate.test(value)) throw new Error("Malformed date");
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error("Malformed date");
  return time;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw new Error("Malformed list");
  return value;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Malformed object");
  return value as Record<string, unknown>;
}

/** Checks the signature over the payload bytes, and only then reads them. */
function verifyDocument(envelope: string, keys: Map<string, KeyObject>): PinDocument | undefined {
  try {
    const outer = record(JSON.parse(envelope));
    if (outer.format !== 1 || typeof outer.key_id !== "string" ||
        typeof outer.payload !== "string" || typeof outer.signature !== "string") return undefined;
    const key = keys.get(outer.key_id);
    if (!key) return undefined;
    const payload = Buffer.from(outer.payload, "base64url");
    if (!verify(null, payload, key, Buffer.from(outer.signature, "base64url"))) return undefined;

    const body = record(JSON.parse(payload.toString("utf8")));
    if (body.format !== 1 || !Number.isSafeInteger(body.serial) || !Array.isArray(body.pin_sets)) return undefined;
    const pinSets = body.pin_sets.map((entry): PinSet => {
      const set = record(entry);
      if (typeof set.id !== "string" || !Array.isArray(set.domains)) throw new Error("Malformed pin set");
      return {
        id: set.id,
        domains: set.domains.map((value) => {
          const domain = record(value);
          if (typeof domain.name !== "string" || typeof domain.include_subdomains !== "boolean") {
            throw new Error("Malformed domain");
          }
          return { name: domain.name.toLowerCase(), includeSubdomains: domain.include_subdomains };
        }),
        pins: new Set(strings(set.pins)),
        expiresAt: date(set.expires_at),
      };
    });
    return {
      serial: body.serial as number,
      expiresAt: date(body.expires_at),
      pinSets,
      promptRoots: new Set(strings(body.prompt_roots)),
      payload: payload.toString("base64"),
      envelope,
    };
  } catch {
    return undefined;
  }
}

/** Keys the student trusted for a set by continuing past a mismatch, for one build only. */
interface Acceptance {
  setId: string;
  spkis: string[];
  buildNumber: string;
  acceptedAt: string;
}

function isAcceptances(value: unknown): value is Acceptance[] {
  return Array.isArray(value) && value.every((entry) => {
    if (typeof entry !== "object" || entry === null) return false;
    const { setId, spkis, buildNumber, acceptedAt } = entry as Record<string, unknown>;
    return typeof setId === "string" && typeof buildNumber === "string" && typeof acceptedAt === "string" &&
      Array.isArray(spkis) && spkis.every((spki) => typeof spki === "string");
  });
}

type Policy = { kind: "not-pinned" } | { kind: "expired"; set: PinSet } | { kind: "pinned"; set: PinSet };

/** A host as a pin set's domains name it: lowercased, without a fully qualified name's trailing dot. */
function hostName(host: string) {
  return host.toLowerCase().replace(/\.$/, "");
}

interface Chain {
  certificates: X509Certificate[];
  spkis: string[];
}

function spkiPin(certificate: X509Certificate) {
  return createHash("sha256").update(certificate.publicKey.export({ type: "spki", format: "der" })).digest("base64");
}

/** The served chain leaf first, completed up to its trust anchor from the trusted authorities. */
function peerChain(socket: TLSSocket): Chain {
  const certificates: X509Certificate[] = [];
  const seen = new Set<string>();
  let peer: DetailedPeerCertificate | undefined = socket.getPeerCertificate(true);
  while (peer?.raw && !seen.has(peer.fingerprint256)) {
    seen.add(peer.fingerprint256);
    certificates.push(new X509Certificate(peer.raw));
    peer = peer.issuerCertificate;
  }
  return { certificates, spkis: certificates.map(spkiPin) };
}

function nameField(name: string, field: "CN" | "O") {
  return name.split("\n").find((line) => line.startsWith(`${field}=`))?.slice(field.length + 1);
}

function summary(certificate: X509Certificate): TlsCertificateSummary {
  const time = (value: Date) => Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  return {
    name: nameField(certificate.subject, "CN") ?? nameField(certificate.subject, "O") ?? certificate.subject,
    issuer: nameField(certificate.issuer, "CN") ?? nameField(certificate.issuer, "O") ?? "",
    notBefore: time(certificate.validFromDate),
    notAfter: time(certificate.validToDate),
    sha256Fingerprint: certificate.fingerprint256.replaceAll(":", " "),
  };
}

interface Mismatch extends Omit<TlsPinPrompt, "id"> {
  setId: string;
  /** The leaf and intermediates, never the root. */
  acceptedSpkis: string[];
  anchorSpki: string;
  chainSpkis: string[];
}

/** Why a school connection was refused, so callers never mistake it for being offline. */
export class SchoolCertificateRefused extends Error {
  readonly code = "ERR_TLS_CERT_PINNED";

  constructor(host: string) {
    super(`The certificate of ${host} does not match its pins`);
  }
}

/**
 * Checks every school connection against the pins and decides whether it may carry requests,
 * whether the student may be asked to continue past a mismatch, and what Continue trusts.
 */
export class SchoolTlsPins {
  private readonly keys = signingKeys();
  private readonly documentCache: LocalCache<string>;
  private readonly acceptanceCache: LocalCache<Acceptance[]>;
  private readonly loaded: Promise<void>;
  private document?: PinDocument;
  private acceptances: Acceptance[] = [];
  private readonly agents = new Map<string, Dispatcher>();
  private readonly refreshes = new Map<string, Promise<boolean>>();
  private readonly failedRefreshAt = new Map<string, number>();
  private lastFetch?: number;
  private fetching?: Promise<void>;
  private prompt?: TlsPinPrompt & Mismatch;
  private promptCount = 0;
  private readonly asked = new Set<string>();
  private readonly promptListeners = new Set<(prompt: TlsPinPrompt | undefined) => void>();

  constructor(
    userData: string,
    private readonly buildNumber: string,
    private readonly documentUrl: URL,
  ) {
    this.documentCache = new LocalCache(join(userData, "tls-pins", "document.json"),
      (data): data is string => typeof data === "string");
    this.acceptanceCache = new LocalCache(join(userData, "tls-pins", "acceptances.json"), isAcceptances);
    this.loaded = this.load();
  }

  /** Sends requests for `host` over connections that passed its pins. */
  dispatcher(host: string): Dispatcher {
    const name = hostName(host);
    let agent = this.agents.get(name);
    if (!agent) {
      // A resumed session skips the certificate exchange, so every connection makes a full one.
      const connect = buildConnector({ maxCachedSessions: 0 });
      agent = new Agent({
        connect: (options, callback) => connect(options, (error, socket) => {
          if (error) return callback(error, null);
          if (!(socket instanceof TLSSocket)) {
            socket.destroy();
            return callback(new SchoolCertificateRefused(name), null);
          }
          this.allows(name, peerChain(socket)).then((allowed) => {
            if (allowed) return callback(null, socket);
            socket.destroy();
            callback(new SchoolCertificateRefused(name), null);
          }, (failure: unknown) => {
            socket.destroy();
            callback(failure instanceof Error ? failure : new SchoolCertificateRefused(name), null);
          });
        }),
      });
      this.agents.set(name, agent);
    }
    return agent;
  }

  /**
   * At the first foreground of a launch, then at most every six hours after a fetch that got the
   * document; after a failure the next foreground tries again. A call during a fetch waits for it.
   */
  fetchIfDue(): Promise<void> {
    if (this.fetching) return this.fetching;
    if (this.lastFetch !== undefined && Date.now() - this.lastFetch < documentInterval) return Promise.resolve();
    this.fetching = this.fetchDocument(false).then(() => {}).finally(() => {
      this.fetching = undefined;
    });
    return this.fetching;
  }

  currentPrompt(): TlsPinPrompt | undefined {
    return this.prompt && this.promptView(this.prompt);
  }

  onPromptChanged(listener: (prompt: TlsPinPrompt | undefined) => void): () => void {
    this.promptListeners.add(listener);
    return () => this.promptListeners.delete(listener);
  }

  /**
   * Continue trusts the shown chain's leaf and intermediates for its set until the build changes.
   * Cancel, or closing the prompt, stores nothing, and the set is not asked about again this
   * launch. Returns whether the app should refresh as when the student returns to it.
   */
  async answerPrompt(id: number, proceed: boolean): Promise<boolean> {
    const prompt = this.prompt;
    if (!prompt || prompt.id !== id) return false;
    this.setPrompt(undefined);
    if (!proceed) return false;
    await this.loaded;
    return this.accept(prompt);
  }

  // Connections

  /** Checks a chain that already passed system trust, the way the Mac app's delegate does. */
  private async allows(host: string, chain: Chain): Promise<boolean> {
    await this.loaded;
    const verdict = this.evaluate(host, chain);
    if (verdict.kind !== "refused") return true;
    // The handshake waits here, so a document fetched now lets this same connection through.
    await this.refreshOnce(verdict.setId);
    if (this.evaluate(host, chain).kind !== "refused") return true;
    const mismatch = this.promptEligible(verdict.setId, host, chain);
    if (mismatch) this.report(mismatch);
    return false;
  }

  private evaluate(host: string, chain: Chain): { kind: "allowed" } | { kind: "refused"; setId: string } {
    const policy = this.policy(host);
    if (policy.kind === "expired") {
      console.error(`TLS pins for ${policy.set.id} expired; ${host} falls back to system trust`);
    }
    if (policy.kind !== "pinned" || chain.spkis.some((spki) => policy.set.pins.has(spki))) return { kind: "allowed" };
    return { kind: "refused", setId: policy.set.id };
  }

  /**
   * A refetch the server answered counts for the launch. After one that failed, the next may
   * start 30 seconds later, so each refused connection does not wait out its own refetch.
   */
  private async refreshOnce(setId: string) {
    let refresh = this.refreshes.get(setId);
    if (!refresh) {
      const failedAt = this.failedRefreshAt.get(setId);
      if (failedAt !== undefined && Date.now() - failedAt < refreshRetryDelay) return;
      refresh = this.fetchDocument(true);
      this.refreshes.set(setId, refresh);
    }
    if (await refresh) return;
    if (this.refreshes.get(setId) === refresh) {
      this.refreshes.delete(setId);
      this.failedRefreshAt.set(setId, Date.now());
    }
  }

  // Pins

  private effectiveSets(now = Date.now()): PinSet[] {
    const document = this.document;
    const newer = document && document.serial > baselineSerial && now < document.expiresAt ? document : undefined;
    return builtInSets.map((builtIn) => {
      const listed = newer?.pinSets.find((set) => set.id === builtIn.id);
      const set = listed
        ? { ...listed, id: builtIn.id, expiresAt: Math.max(builtIn.expiresAt, listed.expiresAt) }
        : builtIn;
      const accepted = this.acceptances.filter((acceptance) => acceptance.setId === builtIn.id)
        .flatMap((acceptance) => acceptance.spkis);
      return { ...set, pins: new Set([...set.pins, ...accepted]) };
    });
  }

  /** The longest matching domain decides a host's set. */
  private policy(host: string, now = Date.now()): Policy {
    const name = hostName(host);
    let best: { set: PinSet; labels: number } | undefined;
    for (const set of this.effectiveSets(now)) {
      for (const domain of set.domains) {
        if (name !== domain.name && !(domain.includeSubdomains && name.endsWith(`.${domain.name}`))) continue;
        const labels = domain.name.split(".").length;
        if (labels > (best?.labels ?? 0)) best = { set, labels };
      }
    }
    if (!best) return { kind: "not-pinned" };
    return now >= best.set.expiresAt ? { kind: "expired", set: best.set } : { kind: "pinned", set: best.set };
  }

  private listsPromptRoot(anchor: string, now = Date.now()) {
    const document = this.document;
    return !!document && now < document.expiresAt && document.promptRoots.has(anchor);
  }

  /**
   * A refused chain may be continued past only when a public root the signed document lists
   * anchors it and at least one certificate sits below that root. Without a document, every
   * mismatch is refused with no prompt.
   */
  private promptEligible(setId: string, host: string, chain: Chain): Mismatch | undefined {
    const anchorSpki = chain.spkis.at(-1);
    const acceptedSpkis = [...new Set(chain.spkis.slice(0, -1))];
    if (!anchorSpki || acceptedSpkis.length === 0 || !this.listsPromptRoot(anchorSpki)) return undefined;
    const [leaf] = chain.certificates;
    return {
      setId,
      host,
      domains: this.effectiveSets().find((set) => set.id === setId)?.domains.map((domain) => domain.name) ?? [],
      issuerOrganization: nameField(leaf.issuer, "O") ?? nameField(leaf.issuer, "CN"),
      certificates: chain.certificates.map(summary),
      acceptedSpkis,
      anchorSpki,
      chainSpkis: chain.spkis,
    };
  }

  /** A newer document or the document's expiry can change the answer while a prompt waits. */
  private isPromptable(mismatch: Mismatch) {
    const policy = this.policy(mismatch.host);
    return policy.kind === "pinned" && policy.set.id === mismatch.setId &&
      !mismatch.chainSpkis.some((spki) => policy.set.pins.has(spki)) && this.listsPromptRoot(mismatch.anchorSpki);
  }

  private accept(mismatch: Mismatch): boolean {
    const policy = this.policy(mismatch.host);
    if (policy.kind !== "pinned") return true;
    if (!mismatch.chainSpkis.some((spki) => policy.set.pins.has(spki))) {
      if (!this.isPromptable(mismatch)) return false;
      const fresh = mismatch.acceptedSpkis.filter((spki) => !policy.set.pins.has(spki));
      if (fresh.length) {
        const acceptance = {
          setId: mismatch.setId, spkis: fresh, buildNumber: this.buildNumber, acceptedAt: new Date().toISOString(),
        };
        this.acceptances = [...this.acceptances, acceptance];
        // Adds to the stored list read again now, since the list read at launch may have failed.
        // A list that still cannot be read is left as it is.
        void this.acceptanceCache.update((stored = []) => [
          ...stored.filter((entry) => entry.buildNumber === this.buildNumber), acceptance,
        ]).catch(() => {});
      }
    }
    return true;
  }

  // Prompt

  /** At most one prompt at a time, and each set at most once per launch. */
  private report(mismatch: Mismatch) {
    if (this.prompt || this.asked.has(mismatch.setId) || !this.isPromptable(mismatch)) return;
    this.asked.add(mismatch.setId);
    this.promptCount += 1;
    this.setPrompt({ ...mismatch, id: this.promptCount });
  }

  private setPrompt(prompt: (TlsPinPrompt & Mismatch) | undefined) {
    this.prompt = prompt;
    const view = prompt && this.promptView(prompt);
    for (const listener of this.promptListeners) listener(view);
  }

  private promptView({ id, host, domains, issuerOrganization, certificates }: TlsPinPrompt): TlsPinPrompt {
    return { id, host, domains, issuerOrganization, certificates };
  }

  // Document

  private async load() {
    const [document, acceptances] = await Promise.all([
      this.documentCache.read().catch(() => undefined),
      this.acceptanceCache.read().catch(() => undefined),
    ]);
    if (document) {
      // Stored copies are verified again, so a changed file never adds pins.
      this.document = verifyDocument(document.data, this.keys);
      if (!this.document) void this.documentCache.clear().catch(() => {});
    }
    const current = (acceptances?.data ?? []).filter((acceptance) => acceptance.buildNumber === this.buildNumber);
    this.acceptances = current;
    if (acceptances && current.length !== acceptances.data.length) {
      void this.acceptanceCache.write(current).catch(() => {});
    }
  }

  /**
   * Fetches the document with system trust only, so a failing pinned host never keeps new pins
   * from arriving. Every failure is silent, and the pins stay as they are. Returns whether the
   * server answered, with any status.
   */
  private async fetchDocument(bypassCache: boolean): Promise<boolean> {
    let envelope: string;
    try {
      const response = await fetch(this.documentUrl, {
        headers: bypassCache ? { "cache-control": "no-cache" } : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        return true;
      }
      envelope = await response.text();
    } catch {
      return false;
    }
    this.lastFetch = Date.now();
    await this.loaded;
    this.acceptDocument(envelope);
    return true;
  }

  /** Rejects an expired document, an older serial, and a different payload under the same serial. */
  private acceptDocument(envelope: string) {
    const document = verifyDocument(envelope, this.keys);
    if (!document || Date.now() >= document.expiresAt) return;
    const held = this.document;
    if (held && (document.serial < held.serial || (document.serial === held.serial && document.payload !== held.payload))) {
      return;
    }
    if (held?.serial === document.serial) return;
    this.document = document;
    // The copy read at launch may have failed, so the saved one is read again: a newer saved
    // document is never replaced, and one that still cannot be read is left as it is.
    void this.documentCache.update((stored) => {
      const saved = stored === undefined ? undefined : verifyDocument(stored, this.keys);
      return saved && saved.serial >= document.serial ? undefined : envelope;
    }).catch(() => {});
    // A prompt the new pins no longer allow closes unanswered.
    if (this.prompt && !this.isPromptable(this.prompt)) this.setPrompt(undefined);
  }
}
