import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { LocalCache } from "./local-cache";

// These snapshots can be downloaded again. Personal marks and timetable edits live separately.
const moodleDirectories = ["moodle", "assignments", "moodle-downloads", "member-pictures"];

async function bytesAt(path: string): Promise<number> {
  try {
    const entry = await lstat(path);
    if (entry.isFile()) return entry.size;
    if (!entry.isDirectory()) return 0;
    let total = 0;
    for (const child of await readdir(path)) total += await bytesAt(join(path, child));
    return total;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
}

/** Owns account data snapshots and downloaded files for this app profile. */
export class PersonalCaches {
  private readonly caches = new Map<string, { clear(): Promise<void>; releaseOnClear?: boolean }>();
  private readonly directory: string;

  constructor(userData: string) {
    this.directory = join(userData, "feature-cache", "personal");
  }

  register<T>(
    name: string, isValid: (data: unknown) => data is T, { releaseOnClear = false } = {},
  ): LocalCache<T> {
    if (!/^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.json$/.test(name) || this.caches.has(name)) {
      throw new Error("Invalid or duplicate personal cache name");
    }
    const cache = new LocalCache(join(this.directory, name), isValid);
    this.caches.set(name, { clear: () => cache.clear(), releaseOnClear });
    return cache;
  }

  registerDirectory(name: string, drain: () => Promise<void>): string {
    if (!/^[a-z0-9-]+$/.test(name) || this.caches.has(name)) {
      throw new Error("Invalid or duplicate personal cache directory");
    }
    this.caches.set(name, { clear: drain });
    return join(this.directory, name);
  }

  async moodleSize(): Promise<number> {
    let total = 0;
    for (const name of moodleDirectories) total += await bytesAt(join(this.directory, name));
    return total;
  }

  async clearMoodle(): Promise<void> {
    for (const name of moodleDirectories) {
      const registered = [...this.caches].filter(([path]) => path === name || path.startsWith(name + "/"));
      await Promise.all(registered.map(([, cache]) => cache.clear()));
      await rm(join(this.directory, name), { recursive: true, force: true, maxRetries: 3 });
    }
  }

  async clear(): Promise<void> {
    // Queue behind writes accepted before the account session was invalidated.
    const registered = [...this.caches];
    await Promise.allSettled(registered.map(([, cache]) => cache.clear()));
    for (const [name, cache] of registered) {
      if (cache.releaseOnClear) this.caches.delete(name);
    }
    // Also remove snapshots for unopened or removed features and interrupted writes.
    await rm(this.directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
