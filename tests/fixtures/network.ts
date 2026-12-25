import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { test as desktopTest, withDesktop } from "./electron";
import { issueTestCertificate, type TestCertificate } from "./test-certificates";
import { ntustPins, pinDocumentPath, signPinDocument, spkiPin } from "./tls-pins";

async function listen(server: Server, protocol: "http" | "https") {
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return `${protocol}://127.0.0.1:${address.port}`;
}

interface Handler {
  respond: RequestListener;
}

type ServerName = "backend" | "school";

interface TestTls {
  /** The certificate authority the test build trusts. */
  authority: TestCertificate;
  /** Serves `certificate` (with its issuers) for new connections until the test ends. */
  serve(server: ServerName, certificate: TestCertificate, chain?: TestCertificate[]): void;
  /**
   * The signed pin document the fake backend publishes. It starts out pinning `authority` for
   * every school host; `undefined` leaves the request to `backendHandler`.
   */
  pinDocument: string | undefined;
  /** How many times the app has asked for the pin document. */
  pinDocumentRequests: number;
  /** Signs a pin document with the key the test build trusts. */
  signPins(document: Parameters<typeof signPinDocument>[1]): string;
}

type LaunchOptions = NonNullable<Parameters<typeof withDesktop>[2]>;

const notFound: RequestListener = (_request, response) => response.writeHead(404).end();

export const test = desktopTest.extend<{
  desktopBuild: "production" | "test";
  backendHandler: Handler;
  schoolHandler: Handler;
  schoolOrigin: string;
  backendOrigin: string;
  testTls: TestTls;
  /** What the `desktop` fixture launches with, for tests that relaunch the app themselves. */
  desktopOptions: LaunchOptions;
}, {
  networkTls: boolean;
  servers: {
    backend: string;
    school: string;
    backendHandler: Handler;
    schoolHandler: Handler;
    tls?: TestTls & { pinKey: string; reset(): void };
  };
}>({
  desktopBuild: ["test", { option: true }],
  // Fake servers speak HTTPS with a certificate from a test-only authority.
  networkTls: [false, { option: true, scope: "worker" }],
  servers: [async ({ networkTls }, use) => {
    const backendHandler = { respond: notFound };
    const schoolHandler = { respond: notFound };
    const published: { tls?: TestTls } = {};
    const listeners = {
      backend: (request, response) => {
        const tls = published.tls;
        if (tls && new URL(request.url ?? "/", "https://127.0.0.1").pathname === pinDocumentPath) {
          tls.pinDocumentRequests += 1;
          if (tls.pinDocument !== undefined) {
            response.writeHead(200, { "content-type": "application/json" }).end(tls.pinDocument);
            return;
          }
        }
        backendHandler.respond(request, response);
      },
      school: (request, response) => schoolHandler.respond(request, response),
    } satisfies Record<ServerName, RequestListener>;
    if (!networkTls) {
      await using backendServer = createServer(listeners.backend);
      await using schoolServer = createServer(listeners.school);
      const [backend, school] = await Promise.all([listen(backendServer, "http"), listen(schoolServer, "http")]);
      await use({ backend, school, backendHandler, schoolHandler });
      return;
    }

    const authority = issueTestCertificate({ subject: "TigerDuck Test Root", authority: true });
    const server = issueTestCertificate({ subject: "127.0.0.1", issuer: authority, hosts: ["127.0.0.1"] });
    const options = (certificate: TestCertificate, chain: TestCertificate[]) => ({
      key: certificate.key,
      cert: [certificate, ...chain].map((entry) => entry.certificate).join(""),
    });
    await using backendServer = createTlsServer(options(server, []), listeners.backend);
    await using schoolServer = createTlsServer(options(server, []), listeners.school);
    const tlsServers = { backend: backendServer, school: schoolServer };
    const serve = (name: ServerName, certificate: TestCertificate, chain: TestCertificate[] = []) => {
      tlsServers[name].setSecureContext(options(certificate, chain));
    };
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const signPins = (document: Parameters<typeof signPinDocument>[1]) => signPinDocument(privateKey, document);
    const authorityPin = spkiPin(authority.certificate);
    const defaultPins = () => signPins({ pinSets: [ntustPins(authorityPin)], promptRoots: [authorityPin] });
    const tls = {
      authority,
      serve,
      signPins,
      pinDocument: defaultPins(),
      pinDocumentRequests: 0,
      // The raw 32-byte Ed25519 key, as the Mac app lists its signing keys.
      pinKey: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64"),
      reset() {
        serve("backend", server);
        serve("school", server);
        this.pinDocument = defaultPins();
        this.pinDocumentRequests = 0;
      },
    };
    published.tls = tls;
    const [backend, school] = await Promise.all([listen(backendServer, "https"), listen(schoolServer, "https")]);
    await use({ backend, school, backendHandler, schoolHandler, tls });
  }, { scope: "worker" }],
  backendHandler: async ({ servers }, use) => {
    try {
      await use(servers.backendHandler);
    } finally {
      servers.backendHandler.respond = notFound;
    }
  },
  schoolHandler: async ({ servers }, use) => {
    try {
      await use(servers.schoolHandler);
    } finally {
      servers.schoolHandler.respond = notFound;
    }
  },
  schoolOrigin: async ({ servers }, use) => {
    await use(servers.school);
  },
  backendOrigin: async ({ servers }, use) => {
    await use(servers.backend);
  },
  testTls: async ({ servers }, use) => {
    if (!servers.tls) throw new Error("Use networkTls: true to serve HTTPS");
    try {
      await use(servers.tls);
    } finally {
      servers.tls.reset();
    }
  },
  desktopOptions: async ({ desktopBuild, servers, systemLanguages }, use) => {
    await use({
      systemLanguages,
      build: desktopBuild,
      testEndpoints: { backend: servers.backend, school: servers.school },
      testCertificateAuthority: servers.tls?.authority.certificate,
      testPinKey: servers.tls?.pinKey,
    });
  },
  desktop: async ({ desktopOptions }, use, testInfo) => {
    await withDesktop(use, testInfo, desktopOptions);
  },
});

export { expect } from "@playwright/test";
