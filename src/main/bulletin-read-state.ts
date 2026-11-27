import { glob, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isBulletinId } from "./bulletin-client";

const maxRetainedIds = 1000;

function retainedIds(ids: Set<number>) {
  return [...ids].sort((left, right) => right - left).slice(0, maxRetainedIds);
}

export class BulletinReadState {
  private pending = Promise.resolve();
  private readIds: number[] | undefined;
  private needsSave = false;
  private readonly pendingReadChanges = new Map<number, boolean>();

  constructor(private readonly file: string) {}

  getReadIds() {
    return this.run(async () => {
      const loaded = await this.loadIfNeeded();
      if (!loaded) return this.sessionReadIds();
      await this.save();
      return loaded;
    });
  }

  setRead(ids: number[], isRead: boolean) {
    return this.run(async () => {
      const previous = await this.loadIfNeeded();
      if (!previous) {
        for (const id of ids) this.pendingReadChanges.set(id, isRead);
        return this.sessionReadIds();
      }
      const updated = new Set(previous);
      for (const id of ids) {
        if (isRead) updated.add(id);
        else updated.delete(id);
      }
      const next = retainedIds(updated);
      if (!this.needsSave && next.length === previous.length && next.every((id, index) => id === previous[index])) {
        return previous;
      }

      this.readIds = next;
      this.needsSave = true;
      await this.save();
      return next;
    });
  }

  clear(): Promise<void> {
    return this.run(async () => {
      this.readIds = [];
      this.needsSave = false;
      this.pendingReadChanges.clear();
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

  private sessionReadIds() {
    const ids = new Set<number>();
    for (const [id, isRead] of this.pendingReadChanges) {
      if (isRead) ids.add(id);
    }
    const retained = retainedIds(ids);
    if (ids.size > retained.length) {
      for (const id of retained) ids.delete(id);
      for (const id of ids) this.pendingReadChanges.delete(id);
    }
    return retained;
  }

  private async loadIfNeeded() {
    if (this.readIds !== undefined) return this.readIds;
    const stored = await this.load();
    if (stored === undefined) return undefined;

    const merged = new Set(stored);
    for (const [id, isRead] of this.pendingReadChanges) {
      if (isRead) merged.add(id);
      else merged.delete(id);
    }
    this.readIds = retainedIds(merged);
    this.needsSave = this.readIds.length !== stored.length ||
      this.readIds.some((id, index) => id !== stored[index]);
    this.pendingReadChanges.clear();
    return this.readIds;
  }

  private async save() {
    if (!this.needsSave) return;
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(temporary, JSON.stringify(this.readIds));
      await rename(temporary, this.file);
      this.needsSave = false;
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
