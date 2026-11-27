import { protocol, session } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const scheme = "tigerduck";
const origin = `${scheme}://desktop`;

// Every desktop window loads one of these pages. They all serve the same renderer bundle.
const pages = { main: "index.html" } as const;
export type DesktopPage = keyof typeof pages;

export function desktopPageUrl(page: DesktopPage) {
  return `${origin}/${pages[page]}`;
}

protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true } },
]);

const assets = new Map<string, { file: string; contentType: string }>([
  ...Object.values(pages).map((page) => [`${origin}/${page}`, { file: "index.html", contentType: "text/html; charset=utf-8" }] as const),
  [`${origin}/index.js`, { file: "index.js", contentType: "text/javascript; charset=utf-8" }],
  [`${origin}/index.css`, { file: "index.css", contentType: "text/css; charset=utf-8" }],
]);

const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function createRendererSession() {
  const rendererSession = session.fromPartition("tigerduck-renderer");
  rendererSession.setPermissionCheckHandler(() => false);
  rendererSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));

  // Electron supports one listener per webRequest event. Keep this guard centralized.
  rendererSession.webRequest.onBeforeRequest(({ url }, reply) => {
    reply({ cancel: !assets.has(url) });
  });

  rendererSession.protocol.handle(scheme, async ({ url, method }) => {
    const asset = assets.get(url);
    if (!asset || method !== "GET") return new Response(null, { status: 404 });

    const body = await readFile(join(__dirname, "../renderer", asset.file));
    return new Response(body, {
      headers: {
        "Content-Type": asset.contentType,
        "Content-Security-Policy": contentSecurityPolicy,
        "Connection-Allowlist": "(response-origin); webrtc=block",
      },
    });
  });

  return rendererSession;
}
