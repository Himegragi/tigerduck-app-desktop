import { shell } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, open, rename, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { CourseMaterialSection } from "../shared/course-materials";
import { accountCacheKey } from "./account-cache-key";
import type { LocalCache } from "./local-cache";
import type { PersonalCaches } from "./personal-caches";
import { schoolFetch } from "./school/school-fetch";
import { moodleOrigin } from "./school/school-http";
import { isRecord } from "./timetable/course-selection";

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

function validMaterial(value: unknown) {
  return isRecord(value) && Number.isSafeInteger(value.id) && typeof value.name === "string" &&
    (value.folderFiles === undefined || Array.isArray(value.folderFiles) && value.folderFiles.every(name => typeof name === "string")) &&
    (value.files === undefined || Array.isArray(value.files) && value.files.every(file =>
      isRecord(file) && typeof file.name === "string" && typeof file.url === "string"));
}

function validCatalog(value: unknown): value is CourseMaterialSection[] {
  return Array.isArray(value) && value.every(section => isRecord(section) && Number.isSafeInteger(section.id) &&
    typeof section.name === "string" && Array.isArray(section.materials) && section.materials.every(validMaterial));
}

export class CourseDownloads {
  private directory: string;
  private catalogs = new Map<string, LocalCache<CourseMaterialSection[]>>();
  private pending = new Map<string, Promise<void>>();
  private controller = new AbortController();

  constructor(private caches: PersonalCaches, private schoolOrigin?: string) {
    this.directory = caches.registerDirectory("moodle-downloads", async () => {
      this.controller.abort();
      await Promise.allSettled(this.pending.values());
      this.controller = new AbortController();
    });
  }

  catalog(student: string, course: number) {
    const name = `moodle/${accountCacheKey(student)}/${course}.json`;
    let cache = this.catalogs.get(name);
    if (!cache) {
      cache = this.caches.register(name, validCatalog);
      this.catalogs.set(name, cache);
    }
    return cache;
  }

  async open(student: string, course: number, url: string, token: () => Promise<string>, current: () => boolean) {
    const catalog = await this.catalog(student, course).read();
    const file = catalog?.data.flatMap(s => s.materials.flatMap(m => m.files ?? [])).find(f => f.url === url);
    const source = new URL(url);
    if (!file || !current() || source.origin !== moodleOrigin || !/^\/(webservice\/)?pluginfile\.php\//.test(source.pathname))
      throw new Error("Unknown Moodle file");
    const folder = join(this.directory, accountCacheKey(student), String(course), createHash("sha256").update(url).digest("hex").slice(0, 24));
    const path = join(folder, localName(file.name));
    if (!this.pending.has(path)) {
      const operation = this.ensureFile(folder, path, source, token, this.controller.signal)
        .finally(() => this.pending.delete(path));
      this.pending.set(path, operation);
    }
    await this.pending.get(path);
    if (!current()) return;
    const handle = await open(path, "r");
    const prefix = Buffer.alloc(4);
    try { await handle.read(prefix, 0, 4, 0); } finally { await handle.close(); }
    if (!current()) return;
    const signature = prefix.toString("latin1");
    const extension = extname(path).slice(1).toLowerCase();
    if (!extension || revealExtensions.has(extension) ||
        signature.startsWith("#!") || signature.startsWith("MZ") || signature === "\x7fELF") {
      shell.showItemInFolder(path);
    } else if (await shell.openPath(path)) throw new Error("Unable to open material");
  }

  private async ensureFile(folder: string, path: string, source: URL, token: () => Promise<string>, signal: AbortSignal) {
    try { await access(path); return; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const response = await schoolFetch(source, {
      method: "POST",
      body: new URLSearchParams({ token: await token() }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
      redirect: "error",
    }, this.schoolOrigin);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Material unavailable");
    }
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const partial = join(folder, randomUUID() + ".part");
    try {
      const handle = await open(partial, "wx", 0o600);
      try { await pipeline(response.body, handle.createWriteStream(), { signal }); } finally { await handle.close(); }
      await rename(partial, path);
    } finally { await rm(partial, { force: true }); }
  }
}
