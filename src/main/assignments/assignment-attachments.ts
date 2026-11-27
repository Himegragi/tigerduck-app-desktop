import { app, dialog, shell } from "electron";
import { createHash } from "node:crypto";
import { createWriteStream, rmSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { basename, extname, join, toNamespacedPath } from "node:path";
import { pipeline } from "node:stream/promises";
import type { AssignmentAttachment } from "../../shared/assignments";
import type { PersonalCaches } from "../personal-caches";
import { schoolFetch } from "../school/school-fetch";
import { moodleOrigin } from "../school/school-http";

export interface StoredAttachment extends AssignmentAttachment {
  path: string;
  mimeType: string;
}

const pluginFilePath = /^\/(?:webservice\/)?pluginfile\.php\/(.+)$/;
const webservicePath = /^\/webservice\/pluginfile\.php\/.+/;
const viewerFormats = new Map([
  [".png", { mime: "image/png", signature: Buffer.from("89504e470d0a1a0a", "hex") }],
  [".jpg", { mime: "image/jpeg", signature: Buffer.from("ffd8ff", "hex") }],
  [".jpeg", { mime: "image/jpeg", signature: Buffer.from("ffd8ff", "hex") }],
]);

async function hasSignature(path: string, expected: Buffer) {
  const file = await open(path, "r");
  try {
    const actual = Buffer.alloc(expected.length);
    const { bytesRead } = await file.read(actual);
    return bytesRead === expected.length && actual.equals(expected);
  } finally {
    await file.close();
  }
}

function mimeType(value: string | null) {
  return value?.split(";")[0].trim().toLowerCase() ?? "";
}

export function assignmentAttachments(value: unknown): StoredAttachment[] {
  if (!Array.isArray(value)) return [];
  const attachments = new Map<string, StoredAttachment>();
  for (const entry of value) {
    if (!entry || typeof entry.filename !== "string" || !entry.filename.trim() ||
        typeof entry.fileurl !== "string") continue;
    const url = URL.parse(entry.fileurl);
    if (!url || url.origin !== moodleOrigin || url.username || url.password) continue;
    const suffix = pluginFilePath.exec(url.pathname)?.[1];
    if (!suffix) continue;
    const path = `/webservice/pluginfile.php/${suffix}`;
    const id = createHash("sha256").update(path).digest("hex");
    attachments.set(id, {
      id, name: entry.filename, path,
      mimeType: mimeType(typeof entry.mimetype === "string" ? entry.mimetype : null),
    });
  }
  return [...attachments.values()];
}

export function isStoredAttachment(value: unknown): value is StoredAttachment {
  if (!value || typeof value !== "object" || !("path" in value) || typeof value.path !== "string") return false;
  const url = URL.parse(value.path, moodleOrigin);
  return !!url && url.origin === moodleOrigin && url.pathname === value.path && webservicePath.test(url.pathname) &&
    "id" in value && typeof value.id === "string" && /^[a-f0-9]{64}$/.test(value.id) &&
    "name" in value && typeof value.name === "string" && !!value.name.trim() &&
    "mimeType" in value && typeof value.mimeType === "string";
}

export class AssignmentAttachments {
  private readonly directory: string;
  private readonly pending = new Set<Promise<unknown>>();
  private account = new AbortController();

  constructor(personalCaches: PersonalCaches, private readonly testSchoolOrigin: string | undefined) {
    this.directory = personalCaches.registerDirectory("attachments", async () => {
      this.account.abort();
      this.account = new AbortController();
      await Promise.allSettled(this.pending);
    });
    app.once("will-quit", () => {
      try {
        rmSync(this.directory, { recursive: true, force: true });
      } catch {
        // Sign-out can retry files still locked by a viewer.
      }
    });
  }

  async open(attachment: StoredAttachment, token: string, isCurrent: () => boolean) {
    if (!isCurrent()) throw new Error("Assignment unavailable");
    const extension = extname(attachment.name).toLowerCase();
    const viewer = viewerFormats.get(extension);
    const signal = AbortSignal.any([this.account.signal, AbortSignal.timeout(60_000)]);
    const { directory, path, served } = await this.track(this.download(
      attachment, token, viewer ? `file${extension}` : "download", signal,
    ));
    let opened = false;
    try {
      if (!isCurrent()) throw new Error("Assignment unavailable");
      const openInViewer = viewer && viewer.mime === served && await hasSignature(path, viewer.signature);
      if (!isCurrent()) throw new Error("Assignment unavailable");
      if (openInViewer) {
        if (await shell.openPath(path)) throw new Error("Attachment unavailable");
        opened = true;
      } else {
        const filename = attachment.name.replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, "_").replace(/[. ]+$/, "");
        const destination = await dialog.showSaveDialog({ defaultPath: filename || undefined });
        if (!destination.canceled && destination.filePath && isCurrent()) {
          await this.track(copyFile(path, destination.filePath));
        }
      }
    } finally {
      if (!opened) await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async track<T>(transfer: Promise<T>): Promise<T> {
    this.pending.add(transfer);
    try {
      return await transfer;
    } finally {
      this.pending.delete(transfer);
    }
  }

  private async download(attachment: StoredAttachment, token: string, filename: string, signal: AbortSignal) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    // Windows mkdtemp needs an extended-length path for deep profiles.
    const staging = await mkdtemp(toNamespacedPath(join(this.directory, "d")));
    // Pass a compact, ordinary path to the system viewer.
    const directory = join(this.directory, basename(staging));
    const path = join(directory, filename);
    try {
      const response = await schoolFetch(new URL(attachment.path, moodleOrigin), {
        method: "POST",
        body: new URLSearchParams({ token }),
        redirect: "error",
        signal,
      }, this.testSchoolOrigin);
      const served = mimeType(response.headers.get("content-type"));
      const expected = attachment.mimeType === "document/unknown" ? "" : attachment.mimeType;
      const isFile = served === expected || (served !== "text/html" && served !== "application/json");
      if (response.status !== 200 || !response.body || !isFile) {
        await response.body?.cancel();
        throw new Error("Attachment unavailable");
      }
      await pipeline(response.body, createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal });
      return { directory, path, served };
    } catch (error) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
}
