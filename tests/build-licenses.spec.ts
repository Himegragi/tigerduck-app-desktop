import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type TestInfo } from "@playwright/test";

/**
 * A project with real translations and sources, whose package-lock.json ships one made-up package,
 * `left-pad`, so the licence list's inputs can be broken one at a time.
 */
async function projectShipping(testInfo: TestInfo, leftPad: { installed: boolean; licenseFile: boolean }) {
  const project = testInfo.outputPath("project");
  const electron = resolve(project, "node_modules/electron");
  await Promise.all([mkdir(electron, { recursive: true }), mkdir(resolve(project, "app-translation"), { recursive: true })]);
  await Promise.all([
    cp("app-translation/source", resolve(project, "app-translation/source"), { recursive: true }),
    cp("app-translation/config", resolve(project, "app-translation/config"), { recursive: true }),
    copyFile("app-translation/LICENSE", resolve(project, "app-translation/LICENSE")),
    cp("name-abbr/LICENSE", resolve(project, "name-abbr/LICENSE")),
    cp("name-abbr/class-name-abbr.json", resolve(project, "name-abbr/class-name-abbr.json")),
    cp("name-abbr/classroom-name-abbr.json", resolve(project, "name-abbr/classroom-name-abbr.json")),
    cp("packaging/icons/256x256.png", resolve(project, "packaging/icons/256x256.png")),
    cp("src", resolve(project, "src"), { recursive: true }),
    copyFile("node_modules/electron/package.json", resolve(electron, "package.json")),
    copyFile("node_modules/electron/LICENSE", resolve(electron, "LICENSE")),
    writeFile(resolve(project, "package-lock.json"), JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "tigerduck-app-desktop" },
        "node_modules/electron": { version: "45.5.0", dev: true },
        "node_modules/left-pad": { version: "1.3.0", license: "WTFPL" },
      },
    })),
  ]);
  if (leftPad.installed) {
    const dir = resolve(project, "node_modules/left-pad");
    await mkdir(dir, { recursive: true });
    await writeFile(resolve(dir, "package.json"), JSON.stringify({ name: "left-pad", version: "1.3.0", license: "WTFPL" }));
    if (leftPad.licenseFile) await writeFile(resolve(dir, "LICENSE"), "Copyright (c) 2026 left-pad authors\n");
  }
  return project;
}

function build(project: string) {
  return spawnSync(process.execPath, [resolve("scripts/build.mjs")], { cwd: project, encoding: "utf8" });
}

test("the desktop build identifies the source of each bundled shared resource", async () => {
  const catalog = JSON.parse(await readFile("dist/main/licenses.json", "utf8"));
  for (const [path, license] of [["app-translation", "AGPL-3.0"], ["name-abbr", "MIT"]]) {
    const pinned = spawnSync("git", ["rev-parse", `HEAD:${path}`], { encoding: "utf8" });
    expect(pinned.status).toBe(0);
    expect(catalog.packages).toContainEqual(expect.objectContaining({
      identity: path,
      license,
      revision: pinned.stdout.trim(),
      url: `https://github.com/tigerduck-app/${path}/tree/${pinned.stdout.trim()}`,
      texts: expect.arrayContaining([expect.objectContaining({ file: "LICENSE" })]),
    }));
  }
});

// Playwright requires a destructured fixtures parameter.
// eslint-disable-next-line no-empty-pattern
test("the build fails when a package that ships with the app has no licence file", async ({}, testInfo) => {
  const result = build(await projectShipping(testInfo, { installed: true, licenseFile: false }));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("left-pad 1.3.0 ships with the app but has no LICENSE or COPYING file");
});

// eslint-disable-next-line no-empty-pattern
test("the build fails when a package that ships with the app is not installed", async ({}, testInfo) => {
  const result = build(await projectShipping(testInfo, { installed: false, licenseFile: false }));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("left-pad 1.3.0 ships with the app but is not installed");
});

// eslint-disable-next-line no-empty-pattern
test("the build fails when the app bundles a package the licence list does not name", async ({}, testInfo) => {
  // The list names only left-pad, while the sources bundle React and the rest.
  const result = build(await projectShipping(testInfo, { installed: true, licenseFile: true }));
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/The app bundles \S*node_modules[/\\]\S+, which is not in the licence list/);
});

// eslint-disable-next-line no-empty-pattern
test("the licence check recovers when a bundled package is added to the inventory", async ({}, testInfo) => {
  const project = await projectShipping(testInfo, { installed: true, licenseFile: true });
  const extra = resolve(project, "node_modules/extra");
  await mkdir(extra);
  const manifest = { name: "extra", version: "1.0.0", license: "MIT" };
  await Promise.all([
    writeFile(resolve(extra, "package.json"), JSON.stringify(manifest)),
    writeFile(resolve(extra, "LICENSE"), "Copyright (c) Fixture"),
    writeFile(resolve(extra, "index.js"), "console.log('extra');"),
    writeFile(resolve(project, "src/main/index.ts"), 'import "extra";'),
    writeFile(resolve(project, "src/preload/index.ts"), ""),
    writeFile(resolve(project, "src/renderer/index.tsx"), ""),
  ]);
  const incomplete = build(project);
  expect(incomplete.status).toBe(1);
  expect(incomplete.stderr).toMatch(/extra.*not in the licence list/);
  expect(incomplete.stdout).toContain("Translations — passed");
  expect(incomplete.stdout).toContain("Bundled licence inventory — failed");

  const lockPath = resolve(project, "package-lock.json");
  const lock = JSON.parse(await readFile(lockPath, "utf8"));
  lock.packages["node_modules/extra"] = manifest;
  await writeFile(lockPath, JSON.stringify(lock));

  // A successful build records the Git revisions of the shared resources.
  for (const resource of ["app-translation", "name-abbr", "."]) {
    const cwd = resolve(project, resource);
    const git = (...args: string[]) => execFileSync("git", [
      "-c", "user.name=Build fixture",
      "-c", "user.email=build-fixture@example.invalid",
      ...args,
    ], { cwd, stdio: "pipe" });
    git("init", "--quiet");
    if (resource === ".") {
      git("-c", "advice.addEmbeddedRepo=false", "add", "--", "app-translation", "name-abbr");
    } else {
      git("add", "--", ".");
    }
    git("commit", "--quiet", "-m", "Pin fixture sources");
  }
  const fixed = build(project);
  expect(fixed.status, fixed.stderr).toBe(0);
  expect(fixed.stdout).toContain("Bundled licence inventory — passed");
  const inventory = JSON.parse(await readFile(resolve(project, "dist/main/licenses.json"), "utf8"));
  expect(inventory.packages).toContainEqual(expect.objectContaining(manifest));
});
