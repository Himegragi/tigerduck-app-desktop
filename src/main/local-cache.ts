import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface CacheSnapshot<T> {
  data: T;
  lastUpdatedAt: string;
}

// Every queued cache operation that has not finished, across all caches, and the sign-outs under way.
const unfinished = new Set<Promise<void>>();

/**
 * Waits for queued cache operations and sign-outs, so quitting right after a change
 * (a switch flipped, then the app closed) does not lose it.
 */
export async function finishCacheWrites(): Promise<void> {
  while (unfinished.size) await Promise.all(unfinished);
}

/** Makes quitting wait for `work` as well. It must end by itself: nothing else limits the wait. */
export function finishBeforeQuit(work: Promise<void>): void {
  const finished = work.then(() => {}, () => {});
  unfinished.add(finished);
  void finished.then(() => unfinished.delete(finished));
}

/** A disposable JSON snapshot. Share one instance per file for ordered access. */
export class LocalCache<T> {
  private pending = Promise.resolve();

  constructor(
    private readonly path: string,
    private readonly isValid: (data: unknown) => data is T,
  ) {}

  read(): Promise<CacheSnapshot<T> | undefined> {
    // Windows cannot replace a snapshot while a read still has the destination open.
    return this.enqueue(() => this.readSnapshot());
  }

  private async readSnapshot(): Promise<CacheSnapshot<T> | undefined> {
    try {
      const snapshot: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (typeof snapshot !== "object" || snapshot === null ||
          !("data" in snapshot) || !("lastUpdatedAt" in snapshot) ||
          typeof snapshot.lastUpdatedAt !== "string" ||
          !Number.isFinite(Date.parse(snapshot.lastUpdatedAt)) || !this.isValid(snapshot.data)) {
        return undefined;
      }
      return { data: snapshot.data, lastUpdatedAt: snapshot.lastUpdatedAt };
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  }

  write(data: T, isCurrent = () => true): Promise<void> {
    return this.enqueue(() => this.writeSnapshot(data, isCurrent));
  }

  update(next: (previous: T | undefined, previousUpdatedAt?: string) => T | undefined,
    lastUpdatedAt?: string | ((previousUpdatedAt?: string) => string | undefined),
    isCurrent = () => true): Promise<void> {
    return this.enqueue(async () => {
      if (!isCurrent()) return;
      const previous = await this.readSnapshot();
      if (!isCurrent()) return;
      const data = next(previous?.data, previous?.lastUpdatedAt);
      if (data !== undefined) await this.writeSnapshot(data, isCurrent,
        typeof lastUpdatedAt === "function" ? lastUpdatedAt(previous?.lastUpdatedAt) : lastUpdatedAt);
    });
  }

  clear(): Promise<void> {
    return this.enqueue(() => rm(this.path, { force: true }));
  }

  private async writeSnapshot(data: T, isCurrent: () => boolean, lastUpdatedAt = new Date().toISOString()): Promise<void> {
    if (!isCurrent()) return;
    const snapshot: CacheSnapshot<T> = { data, lastUpdatedAt };
    const temporaryPath = `${this.path}.${randomUUID()}.tmp`;
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    if (!isCurrent()) return;
    try {
      await writeFile(temporaryPath, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
      if (!isCurrent()) return rm(temporaryPath, { force: true }).catch(() => {});
      await rename(temporaryPath, this.path);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  private enqueue<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = this.pending.then(operation);
    const finished = result.then(() => {}, () => {});
    this.pending = finished;
    finishBeforeQuit(finished);
    return result;
  }
}
