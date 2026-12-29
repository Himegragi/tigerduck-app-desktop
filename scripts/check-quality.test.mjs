import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import test from "node:test";

test("a renderer import across the main process boundary fails until it uses the shared API", () => {
  function lint(input) {
    const result = spawnSync(process.execPath, ["node_modules/eslint/bin/eslint.js",
      "--stdin", "--stdin-filename", "src/renderer/view.ts"], { input, encoding: "utf8" });
    assert.ifError(result.error);
    return result;
  }
  const violation = lint('import "../main/desktop-windows";');
  assert.equal(violation.status, 1, violation.stderr);
  assert.match(violation.stdout, /no-restricted-imports/);
  const repaired = lint('import "../shared/desktop-api";');
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
});

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), "quality-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = join(cwd, "empty-gitconfig");
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  function commit(dir) {
    git("-C", dir, "add", ".");
    git("-C", dir, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture");
  }
  function check() {
    const result = spawnSync(process.execPath, [resolve("scripts/check-resources.mjs")], { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    return result;
  }
  git("init", "-q");
  for (const name of ["app-translation", "name-abbr"]) {
    const url = "https://github.com/tigerduck-app/" + name + ".git";
    git("config", "-f", ".gitmodules", "submodule." + name + ".path", name);
    git("config", "-f", ".gitmodules", "submodule." + name + ".url", url);
    git("init", "-q", name);
    git("-C", name, "remote", "add", "origin", url);
    write(name + "/LICENSE", "Fixture");
  }
  write("name-abbr/class-name-abbr.json", '{"Course":"C"}');
  write("name-abbr/classroom-name-abbr.json", '{"Room":{"shortened_name":"R","pinyin":"","translated":""}}');
  commit("name-abbr");
  commit("app-translation");
  git("add", "--no-warn-embedded-repo", ".");
  commit(".");
  return { cwd, git, write, commit, check };
}

test("a missing resource blocks the PR until the pinned checkout is restored", t => {
  const { cwd, check } = project(t);
  const original = join(cwd, "app-translation");
  const saved = join(cwd, "saved");
  renameSync(original, saved);
  mkdirSync(original);
  const missing = check();
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stderr, /app-translation/);
  rmSync(original, { recursive: true });
  renameSync(saved, original);
  const restored = check();
  assert.equal(restored.status, 0, restored.stderr);
});

test("draft and full PRs publish the applicable results and recover after a failing check", t => {
  const cwd = mkdtempSync(join(tmpdir(), "pr-checks-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const summary = join(cwd, "summary.md");
  function run(profile, lint) {
    const ok = 'node -e "process.exit(0)"';
    writeFileSync(join(cwd, "package.json"), JSON.stringify({
      scripts: {
        typecheck: ok, lint, build: ok, "check:resources": ok, "check:architecture": ok,
        "test:verifier": ok, "test:contract": 'node -e "process.exit(1)"',
      },
    }));
    writeFileSync(summary, "");
    const result = spawnSync(process.execPath, [resolve("scripts/check-quality.mjs"), profile], {
      cwd, env: { ...process.env, GITHUB_STEP_SUMMARY: summary }, encoding: "utf8",
    });
    assert.ifError(result.error);
    return { ...result, report: readFileSync(summary, "utf8") };
  }
  const draft = run("draft", 'node -e "process.exit(1)"');
  assert.equal(draft.status, 1, draft.stdout);
  assert.match(draft.report, /Lint.*failed/);
  assert.match(draft.report, /Build.*passed/);
  assert.doesNotMatch(draft.report, /Architecture|Verifier/);
  const full = run("full", 'node -e "process.exit(0)"');
  assert.equal(full.status, 0, full.stderr);
  for (const label of ["Resources", "Typecheck", "Lint", "Build", "Architecture", "Verifier"]) {
    assert.match(full.report, new RegExp(label + ".*passed"));
  }
});

test("resources must use their official sources even when their commit matches", t => {
  const { git, check } = project(t);
  const origin = git("-C", "name-abbr", "remote", "get-url", "origin");
  git("-C", "name-abbr", "remote", "set-url", "origin", "https://example.invalid/name-abbr.git");
  const redirected = check();
  assert.equal(redirected.status, 1, redirected.stdout);
  assert.match(redirected.stderr, /name-abbr.*source/i);
  git("-C", "name-abbr", "remote", "set-url", "origin", origin);
  const restored = check();
  assert.equal(restored.status, 0, restored.stderr);
});

test("a newer upstream revision is harmless until incompatible abbreviations are pinned", t => {
  const { git, check, write, commit } = project(t);
  const original = git("-C", "name-abbr", "rev-parse", "HEAD");
  write("name-abbr/classroom-name-abbr.json", '{"Room":{"shortened_name":"R","translated":""}}');
  commit("name-abbr");
  git("-C", "name-abbr", "update-ref", "refs/remotes/origin/main", "HEAD");
  const wrongHead = check();
  assert.equal(wrongHead.status, 1, wrongHead.stdout);
  assert.match(wrongHead.stderr, /name-abbr/);
  commit(".");
  const incompatible = check();
  assert.equal(incompatible.status, 1, incompatible.stdout);
  assert.match(incompatible.stderr, /classroom-name-abbr.json/);
  git("-C", "name-abbr", "checkout", "-q", original);
  commit(".");
  const restored = check();
  assert.equal(restored.status, 0, restored.stderr);
});
