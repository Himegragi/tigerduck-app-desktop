import { URL } from "node:url";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import Reporter from "./verification-reporter.mjs";
import { installDependencies, snapshot, suitePassed, validateEvidence, verificationEnv } from "./verification.mjs";

const sha = "a".repeat(40);

test("CI diagnostics preserve progress before cancellation without copying private failure context", t => {
  const reportPath = path.join(fixture(t), "progress.jsonl");
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import Reporter from "./scripts/verification-reporter.mjs";
    const reporter = new Reporter();
    const title = name => ({
      titlePath: () => ["desktop", "backend.spec.ts", name],
      location: { file: "/private-path/backend.spec.ts", line: 10 },
    });
    reporter.onBegin({}, { allTests: () => [title("switch backend"), title("recover session")] });
    reporter.onTestBegin(title("switch backend"), { retry: 0, workerIndex: 1 });
    reporter.onTestEnd(title("switch backend"), {
      retry: 0, workerIndex: 1, duration: 275, status: "failed",
      errors: [{ message: "private-token", location: { file: "/private-path/backend.spec.ts", line: 18 } }],
      stdout: ["private-student"],
    });
    reporter.onTestBegin(title("recover session"), { retry: 0, workerIndex: 1 });
  `], { encoding: "utf8", env: verificationEnv({
    ...process.env, TIGERDUCK_CI_PROGRESS: reportPath, GITHUB_SHA: "b".repeat(40),
    GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: "2",
  }, "fixture", path.join(fixture(t), "suite.json"), sha) });
  assert.equal(run.status, 0, run.stderr);
  const raw = readFileSync(reportPath, "utf8");
  assert.doesNotMatch(raw, /private-token|private-student|private-path/);
  assert.equal(run.stdout, raw);
  const events = raw.trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.event), ["run-start", "test-start", "test-end", "test-start"]);
  assert.deepEqual(events[0], {
    event: "run-start", sha, platform: process.platform, runId: "42", attempt: "2",
    at: events[0].at, total: 2,
  });
  assert.ok(Number.isFinite(Date.parse(events[0].at)));
  assert.equal(events[2].status, "failed");
  assert.equal(events[2].durationMs, 275);
  assert.deepEqual(events[2].failureLines, [18]);
  assert.equal(events[3].title, "desktop > backend.spec.ts > recover session");
});

test("CI diagnostics locate fixture and runner failures without emitting error contents", t => {
  const reportPath = path.join(fixture(t), "progress.jsonl");
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import path from "node:path";
    import Reporter from "./scripts/verification-reporter.mjs";
    const reporter = new Reporter();
    reporter.onTestEnd({
      titlePath: () => ["desktop", "backend.spec.ts", "recover session"],
      location: { file: path.resolve("tests/backend.spec.ts"), line: 10 },
    }, {
      retry: 0, workerIndex: 1, duration: 30000, status: "failed",
      errors: [{
        message: "TimeoutError: private-request",
        location: { file: path.resolve("tests/fixtures/electron.ts"), line: 42, column: 9 },
        snippet: "private-token",
      }],
    });
    reporter.onError({
      message: "Error: ENOENT: private-token",
      stack: "Error: private-token\\n    at setup (" + path.resolve("tests/global-setup.ts") + ":12:5)",
    });
    reporter.onError({
      message: "private-error: private-body",
      location: { file: path.resolve("../private-student/secret.ts"), line: 1, column: 1 },
    });
    reporter.onError({ message: "worker process exited unexpectedly (code=1, signal=null)" });
  `], { encoding: "utf8", env: { ...process.env, TIGERDUCK_CI_PROGRESS: reportPath } });
  assert.equal(run.status, 0, run.stderr);
  const raw = readFileSync(reportPath, "utf8");
  assert.equal(run.stdout, raw);
  assert.doesNotMatch(raw, /private-|secret\.ts/);
  const [testEnd, ...runnerErrors] = raw.trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(testEnd.failureLines, []);
  assert.deepEqual(testEnd.failures, [
    { category: "timeout", file: "tests/fixtures/electron.ts", line: 42, column: 9 },
  ]);
  assert.deepEqual(runnerErrors.map(({ event, failure }) => [event, failure]), [
    ["runner-error", { category: "filesystem", file: "tests/global-setup.ts", line: 12, column: 5 }],
    ["runner-error", { category: "unknown" }],
    ["runner-error", { category: "worker-exit" }],
  ]);
});

const linuxSkips = [
  "desktop > school-password.spec.ts > Windows encrypts the school password, uses it after restart, and deletes it on sign-out",
  "desktop > tigerduck-login.spec.ts > a lost refresh response is retried once and TigerSync recovers through a fresh exchange",
];

function suite(platform, runId) {
  const skipped = platform === "linux" ? [...linuxSkips] : [];
  return { status: "passed", runId, inventory: "b".repeat(64), total: 12, passed: 12 - skipped.length, failed: [], skipped };
}

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "verifier-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function publish(dir, platform, head = sha, changeSuite = report => report) {
  const runId = randomUUID();
  const instant = new Date().toISOString();
  const record = {
    runId, platform, fullCheckout: true, arch: "x64", os: "test", node: "v24.0.0",
    electron: JSON.parse(readFileSync("package-lock.json")).packages["node_modules/electron"].version,
    started: instant, finished: instant, sha: head, status: "passed",
    stages: { install: "passed", typecheck: "passed", lint: "passed", test: "passed" },
    suite: changeSuite(suite(platform, runId)),
  };
  writeFileSync(path.join(dir, platform + ".json"), JSON.stringify(record));
  writeFileSync(path.join(dir, runId + "-suite.json"), JSON.stringify(record.suite));
  return record;
}

test("only the two named Linux skips are accepted", () => {
  for (const platform of ["win32", "linux"]) {
    const report = suite(platform, "id");
    assert.ok(suitePassed(report, platform, "id"));
    for (const skipped of [["unexpected"], [linuxSkips[0], linuxSkips[0]]]) {
      assert.equal(suitePassed({ ...report, skipped, total: report.passed + skipped.length }, platform, "id"), false);
    }
  }
  assert.equal(suitePassed(suite("win32", "id"), "linux", "id"), false);
});

test("reject incomplete, contradictory and stale evidence", t => {
  const dir = fixture(t);
  const record = publish(dir, "win32");
  const read = () => validateEvidence(dir, "win32", sha);
  assert.deepEqual(read(), record);
  for (const change of [
    { fullCheckout: undefined }, { fullCheckout: false }, { arch: "arm64" }, { electron: "1.0.0" }, { node: "v20.0.0" }, { os: "" },
    { sha: "b".repeat(40) }, { stages: { ...record.stages, install: undefined } },
    { finished: undefined }, { status: "running" }, { error: "failed" },
    { suite: { ...record.suite, runId: randomUUID() } }, { suite: { ...record.suite, total: 0 } },
  ]) {
    writeFileSync(path.join(dir, "win32.json"), JSON.stringify({ ...record, ...change }));
    assert.throws(read);
  }
  const latest = publish(dir, "win32");
  const file = path.join(dir, latest.runId + "-suite.json");
  writeFileSync(file, JSON.stringify(record.suite));
  assert.throws(read);
  rmSync(file);
  assert.throws(read);
});

for (const action of ["starts", "completes"]) {
  test("reject mixed readiness when Windows rerun " + action + " during Linux verification", t => {
    const dir = fixture(t);
    publish(dir, "win32");
    mkdirSync(path.join(dir, "linux.json.lock"));
    let first = true;
    assert.throws(() => snapshot(platform => {
      if (platform === "linux" && first) {
        first = false;
        mkdirSync(path.join(dir, "win32.json.lock"));
        publish(dir, "linux");
        rmSync(path.join(dir, "linux.json.lock"), { recursive: true });
        if (action === "completes") {
          publish(dir, "win32");
          rmSync(path.join(dir, "win32.json.lock"), { recursive: true });
        }
      }
      return validateEvidence(dir, platform, sha);
    }), /running|changed/);
    if (action === "completes") assert.equal(snapshot(p => validateEvidence(dir, p, sha)).length, 2);
  });
}

test("official children receive no external keystore override", () => {
  const env = verificationEnv({ Tigerduck_Test_Keystore: "available", PATH: "tools" }, "id", "file");
  assert.deepEqual(env, { PATH: "tools", TIGERDUCK_VERIFICATION_RUN: "id", TIGERDUCK_SUITE_REPORT: "file" });
});

test("reporter records failure when Playwright ends before discovery", t => {
  const file = path.join(fixture(t), "suite.json");
  const prior = process.env.TIGERDUCK_SUITE_REPORT;
  process.env.TIGERDUCK_SUITE_REPORT = file;
  try {
    new Reporter().onEnd({ status: "failed" });
    assert.equal(JSON.parse(readFileSync(file)).status, "failed");
  } finally {
    if (prior === undefined) delete process.env.TIGERDUCK_SUITE_REPORT;
    else process.env.TIGERDUCK_SUITE_REPORT = prior;
  }
});

test("npm ci restores tampered dependency contents while both lockfiles are intact", t => {
  const cwd = fixture(t);
  const pkg = path.join(cwd, "dependency");
  mkdirSync(pkg);
  writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "local-fixture", version: "1.0.0" }));
  writeFileSync(path.join(pkg, "index.js"), "original");
  const env = { ...process.env, npm_config_cache: path.join(cwd, "cache"), npm_config_offline: "true" };
  const npm = (args, dir) => execFileSync(process.execPath, [env.npm_execpath, ...args], { cwd: dir, env });
  npm(["pack", "--pack-destination", cwd], pkg);
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({
    name: "verifier-fixture", version: "1.0.0", devDependencies: { "local-fixture": "file:local-fixture-1.0.0.tgz" },
  }));
  npm(["install"], cwd);
  const installed = path.join(cwd, "node_modules/local-fixture/index.js");
  writeFileSync(installed, "tampered");
  installDependencies({ ...env, npm_config_package_lock_only: "true", npm_config_omit: "dev" }, cwd);
  assert.equal(readFileSync(installed, "utf8"), "original");
});

test("platforms must run the same suite", t => {
  const dir = fixture(t);
  publish(dir, "win32");
  const linux = publish(dir, "linux");
  linux.suite.inventory = "c".repeat(64);
  writeFileSync(path.join(dir, "linux.json"), JSON.stringify(linux));
  writeFileSync(path.join(dir, linux.runId + "-suite.json"), JSON.stringify(linux.suite));
  assert.throws(() => snapshot(p => validateEvidence(dir, p, sha)), /inventory/);
});

function checkoutFixture(t) {
  const root = fixture(t);
  const cwd = path.join(root, "checkout");
  const evidence = path.join(root, "evidence");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = path.join(root, "empty-gitconfig");
  mkdirSync(path.join(cwd, "scripts"), { recursive: true });
  for (const file of ["verify-local.mjs", "verification.mjs"]) {
    copyFileSync(new URL(file, import.meta.url), path.join(cwd, "scripts", file));
  }
  const { scripts } = JSON.parse(readFileSync("package.json"));
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ scripts }));
  copyFileSync("package-lock.json", path.join(cwd, "package-lock.json"));
  mkdirSync(path.join(cwd, "tests"));
  const spec = path.join(cwd, "tests", "tracked.spec.ts");
  writeFileSync(spec, "// tracked test fixture");
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("add", ".");
  git("-c", "user.name=Verifier", "-c", "user.email=verifier@example.invalid", "-c", "commit.gpgSign=false",
    "commit", "--quiet", "-m", "fixture");
  return { root, cwd, git, env, evidence, spec };
}

test("ready through a directory alias must report missing evidence", t => {
  const { root, cwd, env, evidence, git } = checkoutFixture(t);
  const alias = path.join(root, "alias");
  symlinkSync(cwd, alias, process.platform === "win32" ? "junction" : "dir");
  try {
    const head = git("rev-parse", "HEAD");
    for (const args of [
      [path.join(alias, "scripts", "verify-local.mjs"), "ready", evidence, head],
      [process.env.npm_execpath, "run", "verify:ready", "--", evidence, head],
    ]) {
      const result = spawnSync(process.execPath, args, { cwd: alias, env, encoding: "utf8" });
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /ENOENT.*win32\.json/);
    }
  } finally {
    unlinkSync(alias);
  }
});

test("the full verification run passes --forbid-only to Playwright", t => {
  const { root, cwd, env, evidence, git } = checkoutFixture(t);
  writeFileSync(path.join(cwd, "scripts", "verify-linux.sh"), 'exec "$@"\n');
  git("add", "scripts/verify-linux.sh");
  git("-c", "user.name=Verifier", "-c", "user.email=verifier@example.invalid", "-c", "commit.gpgSign=false",
    "commit", "--quiet", "-m", "add display wrapper");
  // Stand in for npm and Electron so the run reaches its test stage without installing anything.
  const log = path.join(root, "npm.log");
  const npm = path.join(root, "npm-fixture.cjs");
  writeFileSync(npm, `
    require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
    if (process.argv[3] === "test") process.exit(1);
  `);
  mkdirSync(path.join(root, "node_modules", "electron"), { recursive: true });
  writeFileSync(path.join(root, "node_modules", "electron", "index.js"), "module.exports = process.execPath;");
  const version = JSON.parse(readFileSync("package-lock.json")).packages["node_modules/electron"].version;
  const preload = path.join(root, "electron-version.cjs");
  writeFileSync(preload, `Object.defineProperty(process.versions, "electron", { value: ${JSON.stringify(version)} });`);
  const result = spawnSync(process.execPath, [path.join("scripts", "verify-local.mjs"), "run", evidence], {
    cwd, encoding: "utf8",
    env: { ...env, npm_execpath: npm, NODE_OPTIONS: `--require "${preload.replaceAll("\\", "/")}"` },
  });
  const calls = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const suiteRun = calls.find(args => args[0] === "run" && args[1] === "test");
  assert.ok(suiteRun, result.stderr);
  assert.ok(suiteRun.slice(suiteRun.indexOf("--") + 1).includes("--forbid-only"), suiteRun.join(" "));
});

test("CI refuses to install or run tests at a different checkout SHA", t => {
  const { cwd, env, evidence } = checkoutFixture(t);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, "run", "verify:ci", "--", evidence, sha],
    { cwd, env, encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Checkout does not match the requested CI head/);
  const record = JSON.parse(readFileSync(path.join(evidence, process.platform + ".json")));
  assert.equal(record.status, "failed");
  assert.deepEqual(record.stages, {});
});

test("the readiness CLI used locally and in CI requires passing evidence from both platforms", t => {
  const { cwd, env, evidence, git } = checkoutFixture(t);
  const head = git("rev-parse", "HEAD");
  mkdirSync(evidence);
  publish(evidence, "win32", head);
  const check = () => spawnSync(process.execPath, [
    process.env.npm_execpath, "run", "verify:ready", "--", evidence, head,
  ], { cwd, env, encoding: "utf8" });
  assert.match(check().stderr, /ENOENT.*linux\.json/);
  for (const changeSuite of [
    report => ({ ...report, skipped: [linuxSkips[0], "another skip"] }),
    report => ({ ...report, status: "failed", failed: ["failed test"] }),
  ]) {
    publish(evidence, "linux", head, changeSuite);
    const result = check();
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /linux requires passing full-suite evidence/);
  }
  publish(evidence, "linux", head);
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"platform": "win32"/);
  assert.match(result.stdout, /"platform": "linux"/);
});

for (const hazard of ["sparse checkout", "skip-worktree", "assume-unchanged"]) {
  test("verify:local rejects a missing tracked test hidden by " + hazard, t => {
    const { cwd, env, evidence, git, spec } = checkoutFixture(t);
    if (hazard === "sparse checkout") {
      git("sparse-checkout", "set", "--no-cone", "/scripts/", "/package.json");
    } else {
      git("update-index", "--" + hazard, "tests/tracked.spec.ts");
      unlinkSync(spec);
    }
    assert.equal(existsSync(spec), false);
    assert.equal(git("status", "--porcelain"), "");
    const result = spawnSync(process.execPath, [process.env.npm_execpath, "run", "verify:local", "--", evidence],
      { cwd, env, encoding: "utf8" });
    assert.equal(result.status, 1, result.stderr);
    const record = JSON.parse(readFileSync(path.join(evidence, process.platform + ".json")));
    assert.equal(record.status, "failed");
    assert.match(record.error, new RegExp(hazard));
    assert.deepEqual(record.stages, {});
  });
}

function handoffFixture(t) {
  const checkout = checkoutFixture(t);
  const { cwd, root, git } = checkout;
  const runner = path.join(root, "npm-fixture.cjs");
  const entry = path.join(cwd, "scripts", "test-handoff.mjs");
  copyFileSync(new URL("test-handoff.mjs", import.meta.url), entry);
  writeFileSync(runner, `
    console.log("Test command started.");
    console.log("Test arguments " + JSON.stringify(process.argv.slice(2)));
    if (process.env.HANDOFF_MUTATION === "dirty") require("node:fs").writeFileSync("dirty.txt", "");
    if (process.env.HANDOFF_MUTATION === "head") {
      require("node:child_process").execFileSync("git", ["update-ref", "HEAD", process.env.OTHER_HEAD]);
    }
  `);
  git("add", "scripts/test-handoff.mjs");
  git("-c", "user.name=Verifier", "-c", "user.email=verifier@example.invalid", "-c", "commit.gpgSign=false",
    "commit", "--quiet", "-m", "add handoff");
  const run = (options = [], env = {}) => spawnSync(process.execPath,
    [entry, ...options, "HEAD", "tests/tracked.spec.ts"],
    { cwd, encoding: "utf8", env: { ...process.env, npm_execpath: runner, ...env } });
  return { ...checkout, run };
}

test("handoff evidence requires a clean checkout and reports its tested commit", t => {
  const { cwd, git, run, spec } = handoffFixture(t);
  const clean = run();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, new RegExp("Handoff passed for commit " + git("rev-parse", "HEAD")));

  for (const file of [spec, path.join(cwd, "untracked.txt")]) {
    writeFileSync(file, "changed");
    const dirty = run();
    assert.equal(dirty.status, 1, dirty.stderr);
    assert.match(dirty.stderr, /requires a clean checkout/);
    assert.doesNotMatch(dirty.stdout, /Test command started|Handoff passed/);
    assert.equal(run(["--list"]).stdout.trim(), "tests/tracked.spec.ts");
    const dev = run(["--dev"]);
    assert.equal(dev.status, 0, dev.stderr);
    assert.match(dev.stdout, /Development run.*\nTest command started/);
    assert.doesNotMatch(dev.stdout, /Handoff passed/);
  }
  assert.match(run([], { npm_execpath: "" }).stderr, /Start handoff tests using npm run test:handoff/);
});

test("handoff evidence fails when the test command dirties the checkout or changes HEAD", t => {
  const { cwd, git, run } = handoffFixture(t);
  const dirty = run([], { HANDOFF_MUTATION: "dirty" });
  assert.equal(dirty.status, 1, dirty.stderr);
  assert.match(dirty.stderr, /Checkout changed during handoff testing.*clean checkout/);
  assert.doesNotMatch(dirty.stdout, /Handoff passed/);
  unlinkSync(path.join(cwd, "dirty.txt"));

  const otherHead = git("-c", "user.name=Verifier", "-c", "user.email=verifier@example.invalid",
    "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "different HEAD with identical files");
  const changed = run([], { HANDOFF_MUTATION: "head", OTHER_HEAD: otherHead });
  assert.equal(changed.status, 1, changed.stderr);
  assert.match(changed.stderr, /Checkout changed during handoff testing.*HEAD no longer matches/);
  assert.doesNotMatch(changed.stdout, /Handoff passed/);
});

test("handoff and development runs pass --forbid-only to Playwright", t => {
  const { run } = handoffFixture(t);
  for (const options of [[], ["--dev"]]) {
    const result = run(options);
    assert.equal(result.status, 0, result.stderr);
    const args = JSON.parse(/^Test arguments (.*)$/m.exec(result.stdout)[1]);
    assert.deepEqual(args.slice(0, 2), ["test", "--"]);
    assert.ok(args.includes("--forbid-only"), args.join(" "));
  }
});

test("either main-process renderer boundary file adds the boundary suite", t => {
  const { cwd, git, run } = handoffFixture(t);
  mkdirSync(path.join(cwd, "src", "main"), { recursive: true });
  writeFileSync(path.join(cwd, "tests", "renderer-boundary.spec.ts"), "// boundary test fixture");
  for (const name of ["renderer-session.ts", "desktop-windows.ts"]) {
    const relative = "src/main/" + name;
    const file = path.join(cwd, relative);
    writeFileSync(file, "// untracked change");
    for (const stage of [false, true]) {
      if (stage) git("add", relative);
      const result = run(["--list"]);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["tests/renderer-boundary.spec.ts", "tests/tracked.spec.ts"]);
    }
    git("reset", "--", relative);
    unlinkSync(file);
  }
  assert.equal(run(["--list"]).stdout.trim(), "tests/tracked.spec.ts");
});
