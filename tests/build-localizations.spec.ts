import { spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

// Playwright requires a destructured fixtures parameter.
// eslint-disable-next-line no-empty-pattern
test("the desktop build rejects fewer than 60 locales", async ({}, testInfo) => {
  const project = testInfo.outputPath("project");
  const source = resolve(project, "app-translation/source");
  const config = resolve(project, "app-translation/config");
  await Promise.all([mkdir(source, { recursive: true }), mkdir(config, { recursive: true })]);
  await Promise.all([
    copyFile("app-translation/source/en.json", resolve(source, "en.json")),
    writeFile(resolve(config, "locales.json"), JSON.stringify({ apple: { aliases: {} } })),
    cp("src", resolve(project, "src"), { recursive: true }),
  ]);

  const result = spawnSync(process.execPath, [resolve("scripts/build.mjs")], {
    cwd: project,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Generated 1 locale(s). At least 60 are required.");
});

// Playwright requires a destructured fixtures parameter.
// eslint-disable-next-line no-empty-pattern
test("the build requires the Apple semester format even when Android ships the same key", async ({}, testInfo) => {
  const project = testInfo.outputPath("project");
  const source = resolve(project, "app-translation/source");
  const config = resolve(project, "app-translation/config");
  await Promise.all([mkdir(source, { recursive: true }), mkdir(config, { recursive: true })]);
  const catalog = JSON.parse(await readFile("app-translation/source/en.json", "utf8"));
  delete catalog.apple.calendar_semester_start;
  await Promise.all([
    writeFile(resolve(source, "en.json"), JSON.stringify(catalog)),
    writeFile(resolve(config, "locales.json"), JSON.stringify({ apple: { aliases: {} } })),
  ]);

  const result = spawnSync(process.execPath, [resolve("scripts/build.mjs")], {
    cwd: project,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Missing translation calendar_semester_start in en.json");
});
