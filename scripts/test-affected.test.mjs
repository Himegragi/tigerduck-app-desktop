import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { URL, fileURLToPath } from "node:url";
import { testCommand } from "./test-affected.mjs";

const script = fileURLToPath(new URL("./test-affected.mjs", import.meta.url));
const preload = "src/preload/index.ts";
const api = "src/shared/desktop-api.ts";
const boundary = "tests/renderer-boundary.spec.ts";
const scores = "tests/scores.spec.ts";
const timetable = "tests/timetable.spec.ts";
const schoolConsumers = [
  "tests/course-downloads.spec.ts", "tests/information-system.spec.ts", "tests/moodle-forums.spec.ts", "tests/school-login.spec.ts",
  "tests/school-password.spec.ts", scores, "tests/timetable-link-login.spec.ts", timetable,
];

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "affected-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "repo");
  const npmStub = path.join(root, "npm-stub.mjs");
  mkdirSync(cwd);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|npm_execpath$)/i.test(key)));
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = path.join(root, "empty-gitconfig");
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  function write(file, content = "initial\n") {
    const target = path.join(cwd, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  function commit() {
    git("add", "-A");
    git("-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "-qm", "Fixture");
  }
  function run(args = [], throughNpm = false) {
    const runEnv = throughNpm ? { ...env, npm_execpath: npmStub } : env;
    const result = spawnSync(process.execPath, [script, ...args], { cwd, env: runEnv, encoding: "utf8" });
    assert.ifError(result.error);
    return result;
  }
  git("init", "-q");
  for (const file of [preload, api, boundary, ...schoolConsumers]) write(file);
  write("scripts/verify-linux.sh", 'exec "$@"\n');
  writeFileSync(npmStub, 'console.log("Electron command received " + process.argv.slice(2).join(" "));\n');
  commit();
  return { cwd, git, write, commit, run };
}

function listed(run, args = []) {
  const result = run(["--list", ...args]);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\r?\n/);
}

test("the two desktop API surfaces each select the boundary spec", t => {
  const { git, write, commit, run } = fixture(t);
  write(preload, "new preload\n");
  assert.deepEqual(listed(run), [boundary]);
  commit();
  write(api, "new desktop API\n");
  git("add", api);
  assert.deepEqual(listed(run, ["--staged"]), [boundary]);
  commit();
  assert.deepEqual(listed(run, ["--range", "HEAD~2...HEAD"]), [boundary]);
});

test("shared school parsers select their consumers and the ranking fixture selects only scores", t => {
  const { write, commit, run } = fixture(t);
  write("tests/fixtures/transcript-rankings.ts");
  assert.deepEqual(listed(run), [scores]);
  commit();
  write("src/main/school/transcript.ts");
  assert.deepEqual(listed(run), [scores, timetable]);
  commit();
  write("src/main/school/school-forms.ts");
  assert.deepEqual(listed(run), schoolConsumers);
});

test("listing staged and range states includes specs absent from the working tree", t => {
  const { cwd, git, write, commit, run } = fixture(t);
  const spec = "tests/new spec.spec.ts";
  write(spec);
  git("add", spec);
  unlinkSync(path.join(cwd, spec));
  assert.deepEqual(listed(run, ["--staged"]), [spec]);
  const staged = run(["--staged"], true);
  assert.equal(staged.status, 1);
  assert.match(staged.stderr, /Selected specs are missing/);
  write(spec);
  commit();
  const range = git("rev-parse", "HEAD~1") + ".." + git("rev-parse", "HEAD");
  git("checkout", "--detach", "HEAD~1");
  assert.deepEqual(listed(run, ["--range", range]), [spec]);
  const historical = run(["--range", range], true);
  assert.equal(historical.status, 1);
  assert.match(historical.stderr, /Selected specs are missing/);
  write(spec, "untracked replacement\n");
  const wrongCheckout = run(["--range", range], true);
  assert.equal(wrongCheckout.status, 1);
  assert.match(wrongCheckout.stderr, /working tree, which differs from the range endpoint/);
});

test("deleted specs and gitlinks are uncovered, while pure docs changes need no run", t => {
  const { cwd, git, write, run } = fixture(t);
  write("docs/guide.md");
  const docs = run([], true);
  assert.equal(docs.status, 0, docs.stderr);
  assert.equal(docs.stdout.trim(), "No affected desktop specs.");
  unlinkSync(path.join(cwd, scores));
  git("add", "-u");
  git("update-index", "--add", "--cacheinfo", `160000,${git("rev-parse", "HEAD")},app-translation`);
  const staged = run(["--staged"]);
  assert.equal(staged.status, 1);
  assert.equal(staged.stdout, "");
  assert.match(staged.stderr, /app-translation\s+tests\/scores\.spec\.ts\s+Run .*npm test/);
});

test("mixed changes report the selected specs, unmapped paths and full suite guidance", t => {
  const { write, run } = fixture(t);
  write(preload, "changed preload\n");
  write("src/main/new.ts");
  write("tests/fixtures/network.ts");
  write("scripts/build.mjs");
  write("playwright.config.ts");
  write("tests/extra.spec.ts");
  const result = run(["--list"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "tests/extra.spec.ts\n" + boundary);
  assert.match(result.stderr, /playwright\.config\.ts\s+scripts\/build\.mjs\s+src\/main\/new\.ts\s+tests\/fixtures\/network\.ts\s+Run .*npm test/);
  assert.match(run().stderr, /npm run test:affected/);
  const executed = run([], true);
  assert.equal(executed.status, 1, executed.stderr);
  assert.match(executed.stdout, /Electron command received test -- .*--forbid-only/);
  assert.match(executed.stderr, /Changes without complete affected-test coverage/);
});

test("dispatch uses the Linux display wrapper and anchors the exact Playwright paths", () => {
  const runtime = { node: "node", npm: "npm-cli.js" };
  const linux = testCommand(["/checkout/" + boundary], { ...runtime, platform: "linux" });
  const windows = testCommand(["E:\\checkout\\" + boundary.replaceAll("/", "\\")], { ...runtime, platform: "win32" });
  assert.deepEqual(linux.slice(0, 5), ["bash", "scripts/verify-linux.sh", "node", "npm-cli.js", "test"]);
  assert.deepEqual(windows.slice(0, 3), ["node", "npm-cli.js", "test"]);
  const filter = new RegExp(windows.at(-1).slice(1, -1));
  assert.match("E:/checkout/" + boundary, filter);
  assert.doesNotMatch("E:/checkout/other-" + boundary, filter);
  assert.doesNotMatch("E:/checkout/" + boundary + ".bak", filter);
});
