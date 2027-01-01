import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { URL, fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./verify-release.mjs", import.meta.url));
const notes = "Users of v1.0.0-test.1 must reinstall manually.\n";

function fixture(t, version = "1.0.0") {
  const root = mkdtempSync(path.join(tmpdir(), "release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "repo");
  const history = path.join(root, "releases.json");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = path.join(root, "empty-gitconfig");
  env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = "Fixture";
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = "fixture@example.invalid";
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  function write(file, content) {
    const target = path.join(cwd, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  function commit() {
    git("add", "-A");
    git("commit", "-qm", "Candidate");
    return git("rev-parse", "HEAD");
  }
  function run(tag = `v${version}`, reviewed = sha) {
    const result = spawnSync(process.execPath, [script, reviewed, tag, history], { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    return result;
  }
  mkdirSync(cwd);
  git("init", "-q");
  writeFileSync(history, JSON.stringify([[{ tag_name: "v1.0.0-test.1", draft: false, prerelease: true }]]));
  write("package.json", JSON.stringify({ version }));
  write(`docs/releases/v${version}.md`, notes);
  const sha = commit();
  return { git, write, commit, run, sha, history };
}

function blocked(result, diagnostic) {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, diagnostic);
  assert.equal(result.stdout, "");
}

test("first stable draft after the test release requires the exact product tag", t => {
  const { run, sha } = fixture(t);
  blocked(run("v1.0.1"), /package.json.*v1\.0\.0/);
  const corrected = run();
  assert.equal(corrected.status, 0, corrected.stderr);
  assert.deepEqual(JSON.parse(corrected.stdout), { sha, version: "1.0.0", tag: "v1.0.0", notes });
});

test("stable upgrades must beat every published stable release across pages", t => {
  const { history, run } = fixture(t, "1.10.0");
  const stable = tag_name => ({ tag_name, draft: false, prerelease: false });
  const check = tag => {
    writeFileSync(history, JSON.stringify([
      [stable("v1.0.0"), { ...stable("v2.0.0"), draft: true }],
      [stable(tag), { ...stable("v3.0.0-beta.1"), prerelease: true }],
    ]));
    return run();
  };
  blocked(check("v1.10.0"), /higher than v1\.10\.0/);
  blocked(check("v1.11.0"), /higher than v1\.11\.0/);
  const upgrade = check("v1.9.9");
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.equal(JSON.parse(upgrade.stdout).version, "1.10.0");
  writeFileSync(history, "[[]]");
  blocked(run(), /first stable.*v1\.0\.0/i);
});

test("unavailable or invalid history cannot count as an empty release list", t => {
  const { history, run } = fixture(t);
  for (const input of ["[]", "not json", "[[{}]]", '[[{"tag_name":"v1.0","draft":false,"prerelease":false}]]']) {
    writeFileSync(history, input);
    blocked(run(), /release history/i);
  }
  writeFileSync(history, "[[]]");
  assert.equal(run().status, 0);
});

test("a prerelease or noncanonical package version cannot be a stable upgrade", t => {
  const { write, commit, history, run } = fixture(t, "1.1.0");
  writeFileSync(history, JSON.stringify([[{ tag_name: "v1.0.0", draft: false, prerelease: false }]]));
  for (const version of ["1.1.0-test.1", "1.01.0", "1.1.0+build", "1.1"]) {
    write("package.json", JSON.stringify({ version }));
    write(`docs/releases/v${version}.md`, notes);
    blocked(run(`v${version}`, commit()), /package.json.*stable/);
  }
});

test("the reviewed SHA and an existing annotated tag must resolve to this checkout", t => {
  const { git, run, sha, write, commit } = fixture(t);
  write("readme.md", "Another revision");
  const current = commit();
  blocked(run(), /reviewed.*SHA.*HEAD/i);
  blocked(run("v1.0.0", current.slice(0, 12)), /reviewed.*SHA.*HEAD/i);
  git("tag", "-a", "v1.0.0", sha, "-m", "Old revision");
  blocked(run("v1.0.0", current), /v1\.0\.0.*different commit/);
  git("tag", "-d", "v1.0.0");
  git("tag", "-a", "v1.0.0", current, "-m", "Correct revision");
  const corrected = run("v1.0.0", current);
  assert.equal(corrected.status, 0, corrected.stderr);
  assert.equal(JSON.parse(corrected.stdout).sha, current);
});

test("only committed, nonempty release notes for the candidate version can be used", t => {
  const { git, write, commit, run } = fixture(t);
  const file = "docs/releases/v1.0.0.md";
  const diagnostic = /commit.*docs\/releases\/v1\.0\.0\.md/i;
  write(file, " \n\t");
  blocked(run("v1.0.0", commit()), diagnostic);
  git("mv", file, "docs/releases/v1.0.1.md");
  write("docs/releases/v1.0.1.md", notes);
  const missing = commit();
  blocked(run("v1.0.0", missing), diagnostic);
  write(file, notes);
  blocked(run("v1.0.0", missing), diagnostic);
  const corrected = run("v1.0.0", commit());
  assert.equal(corrected.status, 0, corrected.stderr);
  assert.equal(JSON.parse(corrected.stdout).notes, notes);
});

test("local changes to the product version cannot be packaged as the reviewed commit", t => {
  const { git, write, run } = fixture(t);
  write("package.json", JSON.stringify({ version: "2.0.0" }));
  blocked(run(), /clean checkout/i);
  git("add", "package.json");
  blocked(run(), /clean checkout/i);
});
