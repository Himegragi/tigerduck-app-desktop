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

  constructor(private readonly file: string) {}

  getReadIds() {
    return this.run(async () => this.readIds ??= await this.load());
  }

  setRead(ids: number[], isRead: boolean) {
    return this.run(async () => {
      const previous = this.readIds ??= await this.load();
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
      const temporary = `${this.file}.${process.pid}.tmp`;
      try {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(temporary, JSON.stringify(next));
        await rename(temporary, this.file);
        this.needsSave = false;
      } catch {
        this.needsSave = true;
        console.warn("Unable to save bulletin read state");
        await rm(temporary, { force: true }).catch(() => {});
      }
      return next;
    });
  }

  clear(): Promise<void> {
    return this.run(async () => {
      this.readIds = [];
      this.needsSave = false;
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

  private async load() {
    try {
      const stored: unknown = JSON.parse(await readFile(this.file, "utf8"));
      return Array.isArray(stored) ? retainedIds(new Set(stored.filter(isBulletinId))) : [];
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn("Unable to load bulletin read state");
      }
      return [];
    }
  }
}
