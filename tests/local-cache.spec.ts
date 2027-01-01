import { readFile } from "node:fs/promises";
import { finishCacheWrites, LocalCache } from "../src/main/local-cache";
import { expect, test } from "@playwright/test";

// eslint-disable-next-line no-empty-pattern
test("reads on either side of a cache update see the corresponding snapshots", async ({}, testInfo) => {
  const cache = new LocalCache(testInfo.outputPath("snapshot.json"),
    (data): data is number => typeof data === "number");
  await cache.write(1);

  const before = cache.read();
  const update = cache.update(previous => (previous ?? 0) + 1);
  const after = cache.read();

  const [oldSnapshot, , newSnapshot] = await Promise.all([before, update, after]);
  expect([oldSnapshot?.data, newSnapshot?.data]).toEqual([1, 2]);
});

// The app waits for this before quitting, so a change saved just before quitting is kept.
// eslint-disable-next-line no-empty-pattern
test("finishing cache writes waits for every write already queued", async ({}, testInfo) => {
  const isNumber = (data: unknown): data is number => typeof data === "number";
  const first = new LocalCache(testInfo.outputPath("first.json"), isNumber);
  const second = new LocalCache(testInfo.outputPath("second.json"), isNumber);

  void first.write(1);
  void first.update((previous) => (previous ?? 0) + 1);
  void second.write(3);
  await finishCacheWrites();

  const saved = async (name: string) => JSON.parse(await readFile(testInfo.outputPath(name), "utf8")).data;
  expect(await saved("first.json")).toBe(2);
  expect(await saved("second.json")).toBe(3);
});
