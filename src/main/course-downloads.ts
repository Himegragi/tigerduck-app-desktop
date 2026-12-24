import { AssignmentMoodleClient, AssignmentRequestError, record, retryingAccessError } from "./assignments/assignment-http";
import { shell } from "electron";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { CourseDownloadProgress, MoodleFile } from "../shared/course-materials";
import { accountCacheKey } from "./account-cache-key";
import { downloadName } from "./course-materials";
import { MoodleFailureError, moodleCodeFailure, moodleFailureDetail } from "./moodle/failure";
import type { PersonalCaches } from "./personal-caches";
import { schoolFetch } from "./school/school-fetch";
import { moodleOrigin } from "./school/school-http";

// Programs, scripts, shell shortcuts and installer packages must never be activated by the app.
const revealExtensions = new Set((
  "exe com msi msix msp mst msixbundle appx appxbundle appinstaller application gadget dll sys drv scr cpl " +
  "bat cmd ps1 ps1xml psd1 psm1 psc1 ps2 vbs vbe vb js jse mjs cjs wsf wsh wsc sct hta chm reg inf ins isp " +
  "lnk pif url website scf settingcontent-ms library-ms search-ms searchconnector-ms diagcab msc hlp workflow " +
  "sh bash zsh fish ksh csh tcsh run bin appimage desktop service so deb rpm flatpak flatpakref snap " +
  "py pyw pyz pyzw pl pm rb php tcl lua jar jnlp class apk command app pkg dmg applescript scpt action"
).split(" "));

function localName(filename: string) {
  const name = filename.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, "_").replace(/[. ]+$/, "");
  if (!name || name.length > 220 || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name))
    throw new Error("Invalid material filename");
  return name;
}

/** A content type without its parameters, as Mac compares types. */
const baseType = (type?: string | null) => type?.split(";")[0].trim().toLowerCase();

/** A Moodle error reply is small; anything longer is a file or an error page. */
const errorReplyLimit = 64 * 1024;

/** Why an answer other than the file was given: like Mac, Moodle's own error says more than the status. */
async function refusedDownload(response: Response) {
  const status = new MoodleFailureError({ kind: "http-status", status: response.status });
  if (!response.body || baseType(response.headers.get("content-type")) !== "application/json") {
    await response.body?.cancel();
    return status;
  }
  let errorcode: unknown;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > errorReplyLimit) return status;
      chunks.push(chunk);
    }
    errorcode = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.errorcode;
  } catch { return status; }
  if (typeof errorcode !== "string") return status;
  // An expired token is renewed and the download tried once more.
  if (errorcode === "invalidtoken") return new AssignmentRequestError("session-expired", false, { errorcode });
  if (errorcode === "accessexception") return new AssignmentRequestError("unavailable", false, { errorcode });
  return new MoodleFailureError(moodleCodeFailure(errorcode));
}

/** A failed system call around a download is the disk. Its own words name a path on this computer. */
function wordDiskError(error: unknown) {
  return error instanceof Error && "syscall" in error
    ? new MoodleFailureError({ kind: "download-not-saved" }) : error;
}

/** The first bytes of a file, which tell what it is. */
async function signatureOf(path: string) {
  const handle = await open(path, "r");
  const prefix = Buffer.alloc(4);
  try { await handle.read(prefix, 0, 4, 0); } finally { await handle.close(); }
  return prefix.toString("latin1");
}

export class CourseDownloads {
  private directory: string;
  private pending = new Map<string, {
    student: string; progress: CourseDownloadProgress; controller: AbortController; operation: Promise<void>;
    stillWanted: () => boolean;
  }>();
  // Like Mac's `MoodleFileDownloads`, a failed download is remembered with its file, not with its page,
  // until the file is asked for again or downloads are cancelled by a sign-out or a cache clear.
  private failures = new Map<string, { student: string; progress: CourseDownloadProgress }>();

  constructor(caches: PersonalCaches, private schoolOrigin: string | undefined, private changed: () => void) {
    this.directory = caches.registerDirectory("moodle-downloads", async () => {
      const transfers = [...this.pending.values()];
      for (const transfer of transfers) transfer.controller.abort();
      await Promise.allSettled(transfers.map(t => t.operation));
      this.failures.clear();
      this.changed();
    });
  }

  progress(student?: string) {
    return [...this.pending.values(), ...this.failures.values()]
      .filter(t => t.student === student).map(t => t.progress);
  }

  cancel(student: string, courseKey: string, url: string) {
    this.pending.get(JSON.stringify([student, courseKey, url]))?.controller.abort();
  }

  private location(student: string, course: number, file: MoodleFile) {
    const url = file.url;
    const source = new URL(url);
    if (source.origin !== moodleOrigin || !/^\/(webservice\/)?pluginfile\.php\//.test(source.pathname))
      throw new Error("Unknown Moodle file");
    const folder = join(this.directory, accountCacheKey(student), String(course), file.savedAs ?? downloadName(url));
    const path = join(folder, localName(file.name));
    return { source, folder, path };
  }

  private async completed(path: string) {
    try { return (await stat(path)).isFile(); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async completedPath(student: string, course: number, file: MoodleFile) {
    const { path } = this.location(student, course, file);
    return await this.completed(path) ? path : undefined;
  }

  /** Downloads the file, then opens or reveals it if the student still waits for it. */
  async open(student: string, course: number, courseKey: string, file: MoodleFile,
    token: (renew: boolean, signal: AbortSignal) => Promise<string>, current: () => boolean, stillWanted: () => boolean) {
    if (!current()) return;
    const { source, folder, path } = this.location(student, course, file);
    const url = file.url;
    const key = JSON.stringify([student, courseKey, url]);
    const underWay = this.pending.get(key);
    if (underWay) {
      // Asked for again, as by a double click, it is still the file to open.
      underWay.stillWanted = stillWanted;
      return;
    }
    const controller = new AbortController();
    // A token can wait for a sign-in. A cancel, a sign-out or a cache clear ends the download without
    // waiting for it, as the sign-in may itself be waiting for the sign-out.
    const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", reject));
    aborted.catch(() => {});
    const progress: CourseDownloadProgress = { courseKey, url, percent: null };
    const transfer = (renew: boolean) => {
      // The one more try after an access error asks with the same token, so it renews none.
      let asked: Promise<string> | undefined;
      const same = () => asked ??= Promise.race([token(renew, controller.signal), aborted]);
      return retryingAccessError(() => this.ensureFile(folder, path, source, file.mimetype, same, controller.signal, current, percent => {
        if (progress.percent === percent) return;
        progress.percent = percent;
        this.changed();
      }));
    };
    const operation = transfer(false).catch(error => {
      if (!controller.signal.aborted && current() && error instanceof AssignmentRequestError && error.kind === "session-expired") return transfer(true);
      throw error;
    });
    const entry = { student, progress, controller, operation, stillWanted };
    this.failures.delete(key);
    this.pending.set(key, entry);
    this.changed();
    try {
      await operation;
    } catch (error) {
      if (!controller.signal.aborted) {
        const failed = wordDiskError(error);
        if (!current()) throw failed;
        // Kept, it reaches every page with the progress. The request answers with nothing, as an answer
        // of its own would race that progress.
        this.failures.set(key, { student,
          progress: { courseKey, url, percent: null, failure: moodleFailureDetail(failed) ?? null } });
        return;
      }
    } finally {
      this.pending.delete(key);
      this.changed();
    }
    if (controller.signal.aborted) return;
    if (!current() || !entry.stillWanted()) return;
    const signature = await signatureOf(path).catch(error => { throw wordDiskError(error); });
    if (!current() || !entry.stillWanted()) return;
    const extension = extname(path).slice(1).toLowerCase();
    if (!extension || revealExtensions.has(extension) ||
        signature.startsWith("#!") || signature.startsWith("MZ") || signature === "\x7fELF") {
      shell.showItemInFolder(path);
    } else {
      // The system says why in words of its own, not in the student's language.
      if (await shell.openPath(path)) throw new MoodleFailureError({ kind: "file-not-opened" });
    }
  }

  private async ensureFile(folder: string, path: string, source: URL, listedType: string | undefined,
    token: () => Promise<string>, signal: AbortSignal, current: () => boolean, update: (percent: number) => void) {
    if (await this.completed(path)) return;
    source.pathname = source.pathname.replace(/^\/pluginfile\.php\//, "/webservice/pluginfile.php/");
    source.searchParams.delete("token");
    const accessToken = await token();
    let response: Response;
    try {
      response = await schoolFetch(source, {
        method: "POST",
        body: new URLSearchParams({ token: accessToken }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
        // The token is never posted on to another address.
        redirect: "manual",
      }, this.schoolOrigin);
    } catch {
      throw new MoodleFailureError({ kind: "unreachable" });
    }
    if (!response.ok || !response.body) throw await refusedDownload(response);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const partial = join(folder, randomUUID() + ".part");
    try {
      const handle = await open(partial, "wx", 0o600);
      const total = response.headers.has("content-encoding") ? 0 : Number(response.headers.get("content-length"));
      let received = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          if (total > 0) update(Math.min(100, Math.floor(received * 100 / total)));
          done(null, chunk);
        },
      });
      try { await pipeline(response.body, counter, handle.createWriteStream(), { signal }); }
      catch (error) {
        // Only the disk fails with a system call here; anything else broke the connection.
        if (error instanceof Error && "syscall" in error) throw error;
        throw new MoodleFailureError({ kind: "unreachable" });
      }
      finally { await handle.close(); }
      const served = baseType(response.headers.get("content-type"));
      if (received <= 65536 && !response.headers.has("content-disposition") && served === "application/json") {
        let value;
        try { value = JSON.parse(await readFile(partial, "utf8")); }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; }
        if (value?.errorcode === "invalidtoken" && Object.keys(value).length === 1) {
          // A genuine JSON file can have exactly this content. Probe with the download credential.
          const client = new AssignmentMoodleClient(accessToken, this.schoolOrigin);
          const info = record(await client.call("core_webservice_get_site_info", {}, signal));
          if (typeof info.userid !== "number" || !Number.isSafeInteger(info.userid) || info.userid <= 0)
            throw new AssignmentRequestError();
        }
        if (typeof value?.errorcode === "string" && typeof value.error === "string" &&
            "stacktrace" in value && "debuginfo" in value)
          throw new AssignmentRequestError(value.errorcode === "invalidtoken" ? "session-expired" : "unavailable", false,
            { errorcode: value.errorcode });
      }
      // Like Mac, another type than the listed one is a page standing in for the file. A file
      // listed without a type may be anything but a page.
      const listed = baseType(listedType);
      if (listed && listed !== "document/unknown" ? served !== listed : served === "text/html")
        throw new MoodleFailureError({ kind: "malformed", detail: served ?? "" });
      signal.throwIfAborted();
      // Not every sign-out ends the downloads, and nothing is saved for a session that has ended.
      if (!current()) return;
      await rename(partial, path);
    } finally { await rm(partial, { force: true }); }
  }
}
