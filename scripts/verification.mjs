import { execFileSync, spawnSync } from "node:child_process";
import console from "node:console";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const [mode, directory, expectedHead, ...extra] = process.argv.slice(2);
const platforms = ["win32", "linux"];
const stages = ["install", "typecheck", "lint", "test"];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function assertFullCheckout(dir) {
  if (git("-C", dir, "config", "--type=bool", "--default=false", "--get", "core.sparseCheckout") === "true") {
    throw new Error("Verification requires sparse checkout to be disabled.");
  }
  // -v lowercases assume-unchanged entries. S marks skip-worktree entries.
  const entries = git("-C", dir, "ls-files", "-v", "-z").split("\0");
  if (entries.some(entry => /^[Sa-z] /.test(entry))) {
    throw new Error("Verification rejects skip-worktree and assume-unchanged index entries.");
  }
}

export function cleanHead() {
  assertFullCheckout(".");
  if (/^[-+U]/m.test(git("submodule", "status", "--recursive"))) {
    throw new Error("Initialize submodules at their recorded commits.");
  }
  const submodules = git("submodule", "foreach", "--quiet", "--recursive", `printf '%s\\0' "$displaypath"`);
  for (const dir of submodules.split("\0").filter(Boolean)) assertFullCheckout(dir);
  if (git("status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")) {
    throw new Error("Verification requires a clean checkout including submodules.");
  }
  return git("rev-parse", "HEAD");
}

function run(program, args, env, cwd = process.cwd()) {
  const result = spawnSync(program, args, { stdio: "inherit", env, cwd });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} exited with ${result.signal ?? result.status}`);
}

function reportPath(platform) {
  return path.resolve(directory, platform + ".json");
}

function save(record) {
  const file = reportPath(record.platform);
  const temp = file + "." + record.runId + ".tmp";
  writeFileSync(temp, JSON.stringify(record, null, 2) + "\n");
  renameSync(temp, file);
}

export function installDependencies(env, cwd) {
  run(process.execPath, [
    env.npm_execpath, "ci", "--include=prod", "--include=dev", "--include=optional", "--include=peer",
    "--os=" + process.platform, "--cpu=" + process.arch, "--ignore-scripts=false",
    "--dry-run=false", "--package-lock-only=false", "--global=false",
  ], env, cwd);
}

function lockedElectronVersion() {
  return JSON.parse(readFileSync("package-lock.json", "utf8")).packages["node_modules/electron"].version;
}

function verify(ciHead) {
  const platform = process.platform;
  if (!platforms.includes(platform)) throw new Error("Use Windows x64 or Linux x64 Node.js.");
  mkdirSync(directory, { recursive: true });
  const record = {
    platform, os: os.release(), arch: process.arch, node: process.version,
    runId: randomUUID(), started: new Date().toISOString(), status: "running", stages: {},
  };
  const lock = reportPath(platform) + ".lock";
  mkdirSync(lock);
  try {
    save(record);
    if (process.arch !== "x64") throw new Error("Verification requires native x64 Node.js.");
    if (!process.env.npm_execpath) throw new Error("Start verification using npm run verify:local -- <evidence-directory>.");
    record.sha = git("rev-parse", "HEAD");
    if (ciHead && record.sha !== ciHead) throw new Error("Checkout does not match the requested CI head.");
    if (cleanHead() !== record.sha) throw new Error("Checkout changed before verification.");
    const report = path.resolve(directory, record.runId + "-suite.json");
    const env = verificationEnv(process.env, record.runId, report, ciHead);
    if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("Verification requires Node.js 24 or newer.");
    record.stages.install = "running";
    save(record);
    try {
      installDependencies(env);
      record.stages.install = "passed";
    } catch (error) {
      record.stages.install = "failed";
      throw error;
    }
    const electron = createRequire(import.meta.url)("electron");
    if (ciHead && platform === "linux") {
      const sandbox = path.join(path.dirname(electron), "chrome-sandbox");
      run("sudo", ["-n", "chown", "root:root", sandbox], env);
      run("sudo", ["-n", "chmod", "4755", sandbox], env);
    }
    const runtime = execFileSync(electron, ["-p", "JSON.stringify([process.platform,process.arch,process.versions.electron])"], {
      encoding: "utf8", env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    });
    const [nativePlatform, nativeArch, version] = JSON.parse(runtime);
    if (nativePlatform !== platform || nativeArch !== "x64" || version !== lockedElectronVersion()) throw new Error("Install native Electron with npm ci on this OS.");
    record.electron = version;
    for (const stage of stages.slice(1)) {
      record.stages[stage] = "running";
      save(record);
      const args = [process.env.npm_execpath, "run", stage];
      if (stage === "test") {
        // Playwright's list reporter includes raw failure context in the workflow log.
        const reporters = env.TIGERDUCK_CI_PROGRESS ? "" : "list,";
        args.push("--", "--forbid-only", "--workers=2", "--reporter=" + reporters + "./scripts/verification-reporter.mjs");
      }
      try {
        if (stage === "test" && platform === "linux") {
          run("bash", ["scripts/verify-linux.sh", process.execPath, ...args], env);
        } else {
          run(process.execPath, args, env);
        }
        if (stage === "test") {
          record.suite = JSON.parse(readFileSync(report, "utf8"));
          if (!suitePassed(record.suite, platform, record.runId)) {
            throw new Error("Invalid suite evidence: " + JSON.stringify(record.suite));
          }
        }
        record.stages[stage] = "passed";
      } catch (error) {
        record.stages[stage] = "failed";
        throw error;
      } finally {
        if (stage === "test" && !record.suite && existsSync(report)) {
          record.suite = JSON.parse(readFileSync(report, "utf8"));
        }
      }
    }
    if (cleanHead() !== record.sha) {
      throw new Error("Checkout changed during verification.");
    }
    record.fullCheckout = true;
    record.status = "passed";
  } catch (error) {
    record.status = "failed";
    record.error = error.message;
    throw error;
  } finally {
    record.finished = new Date().toISOString();
    save(record);
    rmdirSync(lock);
  }
}

const skips = {
  win32: [],
  linux: [
    "desktop > school-password.spec.ts > Windows encrypts the school password, uses it after restart, and deletes it on sign-out",
    "desktop > tigerduck-login.spec.ts > a lost refresh response is retried once and TigerSync recovers through a fresh exchange",
  ],
};

export function verificationEnv(source, runId, report, ciHead) {
  const env = { ...source, TIGERDUCK_SUITE_REPORT: report, TIGERDUCK_VERIFICATION_RUN: runId };
  // On pull requests GitHub supplies the synthetic merge SHA, while CI tests the head.
  if (ciHead) env.GITHUB_SHA = ciHead;
  for (const key of Object.keys(env)) {
    if (["ELECTRON_RUN_AS_NODE", "TIGERDUCK_TEST_KEYSTORE"].includes(key.toUpperCase())) delete env[key];
  }
  return env;
}

export function suitePassed(suite, platform, runId) {
  return suite?.status === "passed" && suite.runId === runId && /^[0-9a-f]{64}$/.test(suite.inventory) &&
    Number.isSafeInteger(suite.passed) && suite.passed > 0 &&
    Array.isArray(suite.failed) && suite.failed.length === 0 && Array.isArray(suite.skipped) &&
    suite.total === suite.passed + suite.skipped.length &&
    isDeepStrictEqual([...suite.skipped].sort(), skips[platform]);
}

export function validateEvidence(dir, platform, head) {
  const file = path.resolve(dir, platform + ".json");
  const checkLock = () => {
    if (existsSync(file + ".lock")) throw new Error(platform + " verification is running or was interrupted.");
  };
  checkLock();
  const record = JSON.parse(readFileSync(file, "utf8"));
  checkLock();
  const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
  if (record.platform !== platform || record.arch !== "x64" || record.fullCheckout !== true || record.sha !== head || record.status !== "passed" ||
      record.error !== undefined || typeof record.os !== "string" || !record.os.trim() ||
      !/^v\d+\.\d+\.\d+$/.test(record.node) || Number(record.node.slice(1).split(".")[0]) < 24 ||
      record.electron !== lockedElectronVersion() ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(record.runId) ||
      !timestamp(record.started) || !timestamp(record.finished) || record.started > record.finished ||
      !isDeepStrictEqual(record.stages, Object.fromEntries(stages.map(stage => [stage, "passed"]))) ||
      !suitePassed(record.suite, platform, record.runId)) {
    throw new Error(platform + " requires passing full-suite evidence for " + head);
  }
  const suiteFile = path.resolve(dir, record.runId + "-suite.json");
  if (!isDeepStrictEqual(JSON.parse(readFileSync(suiteFile, "utf8")), record.suite)) {
    throw new Error(platform + " suite report differs from the platform record.");
  }
  return record;
}

export function snapshot(read) {
  // A completed record is immutable until the next run takes the lock and publishes a fresh UUID.
  // Matching observations bracket a common instant between the two passes.
  const first = platforms.map(read);
  const second = platforms.map(read);
  if (!isDeepStrictEqual(first, second)) throw new Error("Verification changed while checking readiness. Retry.");
  const [windows, linux] = second;
  if (windows.runId === linux.runId || windows.suite.total !== linux.suite.total ||
      windows.suite.inventory !== linux.suite.inventory) {
    throw new Error("Platform records require distinct runs of the same test inventory.");
  }
  return second;
}

function readiness() {
  if (!/^[a-f0-9]{40}$/.test(expectedHead ?? "") || cleanHead() !== expectedHead) {
    throw new Error("Supply the full PR head SHA and check it out cleanly.");
  }
  const records = snapshot(platform => validateEvidence(directory, platform, expectedHead));
  for (const record of records) console.log(JSON.stringify(record, null, 2));
}

export function main() {
  try {
    if (directory && !extra.length && mode === "run" && !expectedHead) verify();
    else if (directory && !extra.length && mode === "ci" && /^[a-f0-9]{40}$/.test(expectedHead ?? "")) verify(expectedHead);
    else if (directory && !extra.length && mode === "ready") readiness();
    else throw new Error("Use verify:local -- <evidence-dir>, or verify:ci/verify:ready -- <evidence-dir> <full-PR-head-SHA>.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
