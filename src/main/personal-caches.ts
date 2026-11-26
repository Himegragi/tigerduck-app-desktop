import { access, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LocalCache } from "./local-cache";

const previousLocations = [
  { name: "assignments", recursive: true },
  { name: "calendar.json", recursive: false },
];

/** Owns account data snapshots and downloaded files for this app profile. */
export class PersonalCaches {
  private readonly caches = new Map<string, { clear(): Promise<void> }>();
  private readonly featureDirectory: string;
  private readonly directory: string;

  constructor(userData: string) {
    this.featureDirectory = join(userData, "feature-cache");
    this.directory = join(this.featureDirectory, "personal");
  }

  async migratePreviousLayout(): Promise<void> {
    await Promise.all(previousLocations.map(async ({ name }) => {
      const previous = join(this.featureDirectory, name);
      const current = join(this.directory, name);
      try {
        await access(previous);
        const exists = await access(current).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return false;
        });
        if (exists) return;
        await mkdir(dirname(current), { recursive: true, mode: 0o700 });
        await rename(previous, current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          console.warn("Unable to migrate a personal cache", error);
        }
      }
    }));
  }

  register<T>(name: string, isValid: (data: unknown) => data is T): LocalCache<T> {
    if (!/^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.json$/.test(name) || this.caches.has(name)) {
      throw new Error("Invalid or duplicate personal cache name");
    }
    const cache = new LocalCache(join(this.directory, name), isValid);
    this.caches.set(name, cache);
    return cache;
  }

  registerDirectory(name: string, drain: () => Promise<void>): string {
    if (!/^[a-z0-9-]+$/.test(name) || this.caches.has(name)) {
      throw new Error("Invalid or duplicate personal cache directory");
    }
    this.caches.set(name, { clear: drain });
    return join(this.directory, name);
  }

  async clear(): Promise<void> {
    // Queue behind writes accepted before the account session was invalidated.
    await Promise.allSettled([...this.caches.values()].map((cache) => cache.clear()));
    // Also remove snapshots for unopened or removed features and interrupted writes.
    const removals = await Promise.allSettled([
      rm(this.directory, { recursive: true, force: true, maxRetries: 3 }),
      ...previousLocations.map(({ name, recursive }) =>
        rm(join(this.featureDirectory, name), { recursive, force: true, maxRetries: 3 })),
    ]);
    const failure = removals.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
}
