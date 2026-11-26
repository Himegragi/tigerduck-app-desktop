import { rm } from "node:fs/promises";
import { join } from "node:path";
import { LocalCache } from "./local-cache";

/** Owns account data snapshots and downloaded files for this app profile. */
export class PersonalCaches {
  private readonly caches = new Map<string, { clear(): Promise<void> }>();
  private readonly directory: string;

  constructor(userData: string) {
    this.directory = join(userData, "feature-cache", "personal");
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
    await rm(this.directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
