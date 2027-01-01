import { once } from "node:events";
import type { RequestListener } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { issueTestCertificate, type TestCertificate } from "./test-certificates";

/** What keeps a request from reaching the backend, none of which a server can answer to. */
export const interruptions = [
  "nothing listening", "a portal's certificate", "a portal's plain HTTP page", "a connection reset in the TLS handshake",
] as const;

/** An HTTPS backend at an address of its own, which a test can put out of the app's reach. */
export async function interruptibleBackend(respond: RequestListener) {
  const serve = (issuer: TestCertificate) => {
    const { key, certificate } = issueTestCertificate({ subject: "127.0.0.1", issuer, hosts: ["127.0.0.1"] });
    return createTlsServer({ key, cert: certificate }, respond);
  };
  const authority = issueTestCertificate({ subject: "TigerDuck Test Root", authority: true });
  const backend = serve(authority);
  // It would answer as the backend does, so that a request sent to it shows.
  const portal = serve(issueTestCertificate({ subject: "Portal Root", authority: true }));
  let interruption: typeof interruptions[number] | undefined;
  // The servers behind it do not know of a connection until its handshake is over.
  const connections = new Set<Socket>();
  const front = createServer((socket) => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
    socket.on("error", () => {});
    if (!interruption) backend.emit("connection", socket);
    else if (interruption === "a portal's certificate") portal.emit("connection", socket);
    else if (interruption === "a portal's plain HTTP page") {
      socket.once("data", () => socket.end("HTTP/1.1 302 Found\r\nLocation: http://portal/\r\nContent-Length: 0\r\n\r\n"));
    } else socket.once("data", () => socket.resetAndDestroy());
  });
  await once(front.listen(0, "127.0.0.1"), "listening");
  const { port } = front.address() as AddressInfo;
  const close = async () => {
    if (!front.listening) return;
    const closed = once(front, "close");
    front.close();
    for (const socket of connections) socket.destroy();
    await closed;
  };
  return {
    origin: `https://127.0.0.1:${port}`,
    /** The certificate authority that vouches for the backend, and not for the portal. */
    authority: authority.certificate,
    async interrupt(by: typeof interruption) {
      interruption = by;
      if (by === "nothing listening") await close();
      else if (!front.listening) await once(front.listen(port, "127.0.0.1"), "listening");
    },
    [Symbol.asyncDispose]: close,
  };
}
