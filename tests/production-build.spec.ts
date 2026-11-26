import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("production application assets omit test settings and the simulated keystore", async () => {
  const dist = resolve(__dirname, "../dist");
  const files = await readdir(dist, { recursive: true, withFileTypes: true });
  for (const file of files.filter((entry) => entry.isFile())) {
    const path = join(file.parentPath, file.name);
    const settings = (await readFile(path, "utf8")).match(/TIGERDUCK_TEST_[A-Z_]+|TigerDuck test keystore/g) ?? [];
    expect(settings, path).toEqual([]);
  }
});
