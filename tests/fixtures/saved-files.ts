import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

/** A file the app may delete at any moment, or undefined once it is gone. */
export async function readUnlessDeleted(path: string): Promise<string | undefined> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await readFile(path, "utf8");
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT") return undefined;
      // Windows answers EPERM while the deletion is under way.
      if (code !== "EPERM" || attempt === 20) throw error;
      await delay(50);
    }
  }
}
