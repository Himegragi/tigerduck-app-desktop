import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { test } from "node:test";

function candidate(t, resource) {
  const cwd = mkdtempSync(join(tmpdir(), "resource-update-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "tests@example.invalid");
  git("config", "user.name", "Resource update tests");
  const before = "1".repeat(40);
  const after = "2".repeat(40);
  for (const path of ["app-translation", "name-abbr"]) {
    git("update-index", "--add", "--cacheinfo", `160000,${before},${path}`);
  }
  git("commit", "-qm", "Current resource pins");
  const base = git("rev-parse", "HEAD");
  if (resource) {
    git("update-index", "--cacheinfo", `160000,${after},${resource}`);
    git("commit", "-qm", "Candidate resource pin");
  }
  return {
    cwd,
    git,
    validate: (baseTip = base) => spawnSync(process.execPath, [resolve("scripts/resource-updates.mjs"), baseTip], {
      cwd, encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: join(cwd, "summary.md") },
    }),
    copy(path) {
      cpSync(path, join(cwd, path), { recursive: true });
    },
  };
}

test("reports both fixed versions and the checks for an independent abbreviation update", (t) => {
  const fixture = candidate(t, "name-abbr");
  mkdirSync(join(fixture.cwd, "name-abbr"));
  fixture.copy("name-abbr/class-name-abbr.json");
  fixture.copy("name-abbr/classroom-name-abbr.json");
  const result = fixture.validate();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /name-abbr.*1111111111111111111111111111111111111111.*2222222222222222222222222222222222222222/);
  assert.match(result.stdout, /course names, classrooms, and original text/);
  assert.equal(readFileSync(join(fixture.cwd, "summary.md"), "utf8").trim(), result.stdout.trim());
});

test("unchanged pins require no candidate catalogs", (t) => {
  const result = candidate(t).validate();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No shared resource pins changed/);
});

test("a shared resource the base branch does not have yet is reported as new and checked", (t) => {
  const fixture = candidate(t);
  fixture.git("checkout", "-q", "--orphan", "without-name-abbr");
  fixture.git("rm", "-q", "--cached", "name-abbr");
  fixture.git("commit", "-qm", "Base without the abbreviation tables");
  const base = fixture.git("rev-parse", "HEAD");
  fixture.git("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},name-abbr`);
  fixture.git("commit", "-qm", "Add the abbreviation tables");
  mkdirSync(join(fixture.cwd, "name-abbr"));
  fixture.copy("name-abbr/class-name-abbr.json");
  fixture.copy("name-abbr/classroom-name-abbr.json");

  const added = fixture.validate(base);
  assert.equal(added.status, 0, added.stderr);
  assert.match(added.stdout, /\| name-abbr \| Not present \| `1{40}` \|/);
  assert.doesNotMatch(added.stdout, /app-translation/);

  writeFileSync(join(fixture.cwd, "name-abbr/classroom-name-abbr.json"), '{"Studio Z":{"shortened_name":"Studio"}}');
  const incompatible = fixture.validate(base);
  assert.equal(incompatible.status, 1);
  assert.match(incompatible.stderr, /Invalid abbreviation in classroom-name-abbr: Studio Z/);
});

test("rejects a candidate that drops a shared resource", (t) => {
  const fixture = candidate(t);
  const base = fixture.git("rev-parse", "HEAD");
  fixture.git("rm", "-q", "--cached", "name-abbr");
  fixture.git("commit", "-qm", "Drop the abbreviation tables");
  const result = fixture.validate(base);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing gitlink for name-abbr/);
});

test("a translation pin advanced only on the base branch does not trigger retirement", (t) => {
  const fixture = candidate(t);
  fixture.git("commit", "--allow-empty", "-qm", "Unrelated PR change");
  const head = fixture.git("rev-parse", "HEAD");
  fixture.git("checkout", "-q", "--detach", "HEAD^");
  fixture.git("update-index", "--cacheinfo", `160000,${"2".repeat(40)},app-translation`);
  fixture.git("commit", "-qm", "Advance the base translation pin");
  const baseTip = fixture.git("rev-parse", "HEAD");
  fixture.git("checkout", "-q", "--detach", head);

  fixture.copy("app-translation/source");
  fixture.copy("app-translation/config");
  const source = join(fixture.cwd, "app-translation/source");
  for (const file of readdirSync(source).filter((name) => name.endsWith(".json"))) {
    const path = join(source, file);
    const catalog = JSON.parse(readFileSync(path, "utf8"));
    catalog.shared.desktop_show_in_folder = "Official folder action";
    writeFileSync(path, JSON.stringify(catalog));
  }

  const result = fixture.validate(baseTip);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No shared resource pins changed/);
});

test("rejects an incompatible classroom table", (t) => {
  const fixture = candidate(t, "name-abbr");
  mkdirSync(join(fixture.cwd, "name-abbr"));
  fixture.copy("name-abbr/class-name-abbr.json");
  writeFileSync(join(fixture.cwd, "name-abbr/classroom-name-abbr.json"), '{"Studio Z":{"shortened_name":"Studio"}}');
  const result = fixture.validate();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid abbreviation in classroom-name-abbr: Studio Z/);
});

test("rejects a translation candidate missing a required key", (t) => {
  const fixture = candidate(t, "app-translation");
  mkdirSync(join(fixture.cwd, "app-translation"));
  fixture.copy("app-translation/source");
  fixture.copy("app-translation/config");
  const path = join(fixture.cwd, "app-translation/source/en.json");
  const catalog = JSON.parse(readFileSync(path, "utf8"));
  delete catalog.shared.settings_section_abbreviation;
  writeFileSync(path, JSON.stringify(catalog));
  const result = fixture.validate();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing translation settings_section_abbreviation in en.json/);
  // The failing candidate is the one whose pins a maintainer needs to see.
  assert.match(readFileSync(join(fixture.cwd, "summary.md"), "utf8"), /app-translation.*1{40}.*2{40}/);
});

test("rejects a normalized duplicate even when the last shipped match has the pending key", (t) => {
  const fixture = candidate(t, "app-translation");
  fixture.copy("app-translation/source");
  fixture.copy("app-translation/config");
  const path = join(fixture.cwd, "app-translation/source/en.json");
  const catalog = JSON.parse(readFileSync(path, "utf8"));
  const pending = JSON.parse(readFileSync("scripts/pending-desktop-translations.json", "utf8"));
  const folderAction = pending.en.desktop_show_in_folder;
  catalog.shared.unrelated_folder_action = `  ${folderAction.toUpperCase().replaceAll(" ", "  ")}  `;
  catalog.apple.desktop_show_in_folder = folderAction;
  writeFileSync(path, JSON.stringify(catalog));

  const duplicate = fixture.validate();
  assert.equal(duplicate.status, 1, duplicate.stderr);
  assert.match(duplicate.stderr, /Pending English translation desktop_show_in_folder duplicates shipped translation unrelated_folder_action/);

  delete catalog.shared.unrelated_folder_action;
  writeFileSync(path, JSON.stringify(catalog));
  const compatible = fixture.validate();
  assert.equal(compatible.status, 0, compatible.stderr);
});

test("requires retiring temporary strings when the candidate supplies the key in every locale", (t) => {
  const fixture = candidate(t, "app-translation");
  mkdirSync(join(fixture.cwd, "app-translation"));
  fixture.copy("app-translation/source");
  fixture.copy("app-translation/config");
  const source = join(fixture.cwd, "app-translation/source");
  for (const file of readdirSync(source).filter((name) => name.endsWith(".json"))) {
    const path = join(source, file);
    const catalog = JSON.parse(readFileSync(path, "utf8"));
    catalog.shared.desktop_show_in_folder = `Official folder action (${file})`;
    writeFileSync(path, JSON.stringify(catalog));
  }
  const result = fixture.validate();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Retire temporary translations now supplied by upstream:.*\bdesktop_show_in_folder\b/);
});
