import { glob, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isBulletinId } from "./bulletin-client";

const maxRetainedIds = 1000;

function retainedIds(ids: Set<number>) {
  return [...ids].sort((left, right) => right - left).slice(0, maxRetainedIds);
}

function applyReadChange(previous: number[], ids: number[], isRead: boolean) {
  const updated = new Set(previous);
  for (const id of ids) {
    if (isRead) updated.add(id);
    else updated.delete(id);
  }
  return retainedIds(updated);
}

export class BulletinReadState {
  private pending = Promise.resolve();
  private readIds: number[] | undefined;
  private needsSave = false;
  private sessionReadIds: number[] = [];
  private readonly pendingReadChanges: { marked: number[]; unmarked: Set<number> }[] = [];

  constructor(private readonly file: string) {}

  getReadIds(isCurrent = () => true) {
    return this.run(async () => {
      const loaded = await this.loadIfNeeded(isCurrent);
      if (!isCurrent()) return [];
      if (!loaded) return this.sessionReadIds;
      await this.save(isCurrent);
      return isCurrent() ? loaded : [];
    });
  }

  setRead(ids: number[], isRead: boolean, isCurrent = () => true) {
    return this.run(async () => {
      const previous = await this.loadIfNeeded(isCurrent);
      if (!isCurrent()) return [];
      if (!previous) {
        this.rememberReadChange(ids, isRead);
        this.sessionReadIds = applyReadChange(this.sessionReadIds, ids, isRead);
        return this.sessionReadIds;
      }
      const next = applyReadChange(previous, ids, isRead);
      if (!this.needsSave && next.length === previous.length && next.every((id, index) => id === previous[index])) {
        return previous;
      }

      this.readIds = next;
      this.needsSave = true;
      await this.save(isCurrent);
      return isCurrent() ? next : [];
    });
  }

  drain() {
    return this.pending;
  }

  clear(): Promise<void> {
    return this.run(async () => {
      this.readIds = [];
      this.needsSave = false;
      this.pendingReadChanges.length = 0;
      this.sessionReadIds = [];
      const directory = dirname(this.file);
      await rm(this.file, { force: true });
      for await (const temporary of glob(`${basename(this.file)}.*.tmp`, { cwd: directory })) {
        await rm(join(directory, temporary), { force: true });
      }
    });
  }

  private run<T>(operation: () => Promise<T>) {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private rememberReadChange(ids: number[], isRead: boolean) {
    if (ids.length === 0) return;
    const marked = isRead ? new Set(ids) : undefined;
    let change = this.pendingReadChanges.at(-1);
    // A mark can share the previous cap step if it restores every intervening unmark.
    if (marked && change) {
      for (const id of change.unmarked) {
        if (marked.has(id)) continue;
        change = undefined;
        break;
      }
    }
    if (!change) {
      change = { marked: [], unmarked: new Set() };
      this.pendingReadChanges.push(change);
    }

    if (marked) {
      for (const id of change.marked) marked.add(id);
      change.marked = retainedIds(marked);
      change.unmarked.clear();
    } else {
      for (const id of ids) change.unmarked.add(id);
    }
  }

  private async loadIfNeeded(isCurrent: () => boolean) {
    if (!isCurrent()) return;
    if (this.readIds !== undefined) return this.readIds;
    const stored = await this.load();
    if (!isCurrent() || stored === undefined) return;

    // Apply each cap before its unmarks so evicted stored IDs stay evicted.
    this.readIds = this.pendingReadChanges.reduce(
      (previous, { marked, unmarked }) => applyReadChange(previous, marked, true).filter((id) => !unmarked.has(id)),
      stored,
    );
    this.needsSave = this.readIds.length !== stored.length ||
      this.readIds.some((id, index) => id !== stored[index]);
    this.pendingReadChanges.length = 0;
    this.sessionReadIds = [];
    return this.readIds;
  }

  private async save(isCurrent: () => boolean) {
    if (!this.needsSave || !isCurrent()) return;
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      if (!isCurrent()) return;
      await writeFile(temporary, JSON.stringify(this.readIds));
      if (!isCurrent()) return rm(temporary, { force: true }).catch(() => {});
      await rename(temporary, this.file);
      if (isCurrent()) this.needsSave = false;
    } catch {
      console.warn("Unable to save bulletin read state");
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  private async load() {
    try {
      const stored: unknown = JSON.parse(await readFile(this.file, "utf8"));
      return Array.isArray(stored) ? retainedIds(new Set(stored.filter(isBulletinId))) : [];
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return [];
      console.warn("Unable to load bulletin read state");
      return undefined;
    }
  }
}
