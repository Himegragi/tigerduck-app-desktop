import { app, dialog, shell } from "electron";
import { createHash } from "node:crypto";
import { createWriteStream, rmSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { AssignmentAttachment } from "../../shared/assignments";
import { moodleOrigin } from "../school/school-http";

export interface StoredAttachment extends AssignmentAttachment {
  path: string;
  mimeType: string;
}

const pluginFilePath = /^\/(?:webservice\/)?pluginfile\.php\/(.+)$/;
const webservicePath = /^\/webservice\/pluginfile\.php\/.+/;
const documentExtensions = new Set([
  ".pdf", ".txt", ".csv", ".md", ".doc", ".docx", ".odt", ".xls", ".xlsx", ".ods",
  ".ppt", ".pptx", ".odp", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff",
]);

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

const openedDirectories = new Set<string>();
export async function clearOpenedAssignmentAttachments() {
  await Promise.all([...openedDirectories].map(async (directory) => {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    openedDirectories.delete(directory);
  }));
}

app.once("will-quit", () => {
  for (const directory of openedDirectories) {
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch {
      // A viewer can keep its file locked after TigerDuck exits.
    }
  }
});

export async function openAssignmentAttachment(
  attachment: StoredAttachment,
  token: string,
  testSchoolOrigin: string | undefined,
  accountSignal: AbortSignal,
  isCurrent: () => boolean,
) {
  const url = new URL(attachment.path, testSchoolOrigin ?? moodleOrigin);
  const directory = await mkdtemp(join(tmpdir(), "tigerduck-assignment-"));
  const extension = extname(attachment.name).toLowerCase();
  const filename = attachment.name.replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, "_").replace(/[. ]+$/, "");
  const openInViewer = documentExtensions.has(extension);
  const path = join(directory, openInViewer ? `attachment${extension}` : "download");
  try {
    if (!isCurrent()) throw new Error("Assignment unavailable");
    const response = await fetch(url, {
      method: "POST",
      body: new URLSearchParams({ token }),
      redirect: "error",
      signal: AbortSignal.any([accountSignal, AbortSignal.timeout(60_000)]),
    });
    const served = mimeType(response.headers.get("content-type"));
    const expected = attachment.mimeType === "document/unknown" ? "" : attachment.mimeType;
    const isFile = expected ? served === expected : served !== "text/html" && served !== "application/json";
    if (response.status !== 200 || !response.body || !isFile) {
      await response.body?.cancel();
      throw new Error("Attachment unavailable");
    }
    await pipeline(response.body, createWriteStream(path, { flags: "wx", mode: 0o600 }));
    if (!isCurrent()) throw new Error("Assignment unavailable");
    if (openInViewer) {
      openedDirectories.add(directory);
      try {
        if (await shell.openPath(path)) throw new Error("Attachment unavailable");
      } catch (error) {
        openedDirectories.delete(directory);
        throw error;
      }
    } else {
      const destination = await dialog.showSaveDialog({ defaultPath: filename || "attachment" });
      if (!destination.canceled && destination.filePath && isCurrent()) {
        await copyFile(path, destination.filePath);
      }
    }
  } finally {
    if (!openedDirectories.has(directory)) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
