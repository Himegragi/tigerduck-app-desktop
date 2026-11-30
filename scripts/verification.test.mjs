import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import Reporter from "./verification-reporter.mjs";
import { installDependencies, snapshot, suitePassed, validateEvidence, verificationEnv } from "./verify-local.mjs";

const sha = "a".repeat(40);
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

function publish(dir, platform) {
  const runId = randomUUID();
  const instant = new Date().toISOString();
  const record = {
    runId, platform, arch: "x64", os: "test", node: "v24.0.0",
    electron: JSON.parse(readFileSync("package-lock.json")).packages["node_modules/electron"].version,
    started: instant, finished: instant, sha, status: "passed",
    stages: { install: "passed", typecheck: "passed", lint: "passed", test: "passed" },
    suite: suite(platform, runId),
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
    { arch: "arm64" }, { electron: "1.0.0" }, { node: "v20.0.0" }, { os: "" },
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
