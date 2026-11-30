import { execFileSync, spawnSync } from "node:child_process";
import console from "node:console";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const [mode, directory, expectedHead, ...extra] = process.argv.slice(2);
const platforms = ["win32", "linux"];
const stages = ["typecheck", "lint", "test"];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function cleanHead() {
  if (git("status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")) {
    throw new Error("Verification requires a clean checkout including submodules.");
  }
  return git("rev-parse", "HEAD");
}

function run(program, args, env) {
  const result = spawnSync(program, args, { stdio: "inherit", env });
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

function verify() {
  const platform = process.platform;
  if (!platforms.includes(platform)) throw new Error("Use Windows or Linux Node.js.");
  mkdirSync(directory, { recursive: true });
  const record = {
    platform, os: os.release(), arch: process.arch, node: process.version,
    runId: randomUUID(), started: new Date().toISOString(), status: "running", stages: {},
  };
  const lock = reportPath(platform) + ".lock";
  mkdirSync(lock);
  try {
    save(record);
    record.sha = git("rev-parse", "HEAD");
    cleanHead();
    if (/^[-+U]/m.test(git("submodule", "status", "--recursive"))) {
      throw new Error("Initialize submodules at their recorded commits.");
    }
    const electron = createRequire(import.meta.url)("electron");
    const runtime = execFileSync(electron, ["-p", "JSON.stringify([process.platform,process.versions.electron])"], {
      encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    const [nativePlatform, version] = JSON.parse(runtime);
    if (nativePlatform !== platform || !version) throw new Error("Install native Electron with npm ci on this OS.");
    record.electron = version;
    const report = path.resolve(directory, record.runId + "-suite.json");
    const env = { ...process.env, TIGERDUCK_SUITE_REPORT: report };
    delete env.ELECTRON_RUN_AS_NODE;
    for (const stage of stages) {
      record.stages[stage] = "running";
      save(record);
      const args = [process.env.npm_execpath, "run", stage];
      if (stage === "test") args.push("--", "--forbid-only", "--workers=2", "--reporter=list,./scripts/verification-reporter.mjs");
      try {
        if (stage === "test" && platform === "linux") {
          run("bash", ["scripts/verify-linux.sh", process.execPath, ...args], env);
        } else {
          run(process.execPath, args, env);
        }
        record.stages[stage] = "passed";
      } catch (error) {
        record.stages[stage] = "failed";
        throw error;
      } finally {
        if (stage === "test") {
          try {
            record.suite = JSON.parse(readFileSync(report, "utf8"));
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        }
      }
    }
    if (!suitePassed(record.suite) || cleanHead() !== record.sha) {
      throw new Error("Suite evidence or final checkout verification failed.");
    }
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

function suitePassed(suite) {
  return suite?.status === "passed" && Number.isSafeInteger(suite.passed) && suite.passed > 0 &&
    Array.isArray(suite.failed) && suite.failed.length === 0 && Array.isArray(suite.skipped);
}

function readiness() {
  if (!/^[a-f0-9]{40}$/.test(expectedHead ?? "") || cleanHead() !== expectedHead) {
    throw new Error("Supply the full PR head SHA and check it out cleanly.");
  }
  for (const platform of platforms) {
    try {
      if (existsSync(reportPath(platform) + ".lock")) throw new Error("Verification is running or was interrupted.");
      const record = JSON.parse(readFileSync(reportPath(platform), "utf8"));
      console.log(JSON.stringify(record, null, 2));
      if (record.platform !== platform || record.sha !== expectedHead || record.status !== "passed" ||
          !stages.every(stage => record.stages?.[stage] === "passed") || !suitePassed(record.suite)) {
        throw new Error("Passing full-suite evidence required for " + expectedHead);
      }
    } catch (error) {
      console.error(platform, error.message);
      process.exitCode = 1;
    }
  }
}

try {
  if (directory && !extra.length && mode === "run" && !expectedHead) verify();
  else if (directory && !extra.length && mode === "ready") readiness();
  else throw new Error("Use verify:local -- <evidence-dir> or verify:ready -- <evidence-dir> <full-PR-head-SHA>.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
