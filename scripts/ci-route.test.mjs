import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { URL, fileURLToPath } from "node:url";
import { load } from "js-yaml";

const { jobs } = load(readFileSync(".github/workflows/ci.yml", "utf8"));

test("both full verification runners retain progress for failed and interrupted attempts", () => {
  const workflow = load(readFileSync(jobs.checks.uses, "utf8"));
  const { steps, strategy } = Object.values(workflow.jobs).find(job =>
    job.steps.some(step => step.run?.includes("npm run verify:ci")));
  assert.deepEqual(strategy.matrix.os, ["windows-2025", "ubuntu-24.04"]);
  const verify = steps.find(step => step.run?.includes("npm run verify:ci"));
  const progress = verify.env.TIGERDUCK_CI_PROGRESS;
  assert.ok(progress, "verification must stream progress");
  const upload = steps.find(step => step.uses?.startsWith("actions/upload-artifact@") && step.with.path === progress);
  assert.equal(upload.if, "always()");
  assert.ok(steps.indexOf(upload) > steps.indexOf(verify));
  assert.equal(upload.with.name, "playwright-${{ matrix.os }}-${{ github.run_id }}-attempt-${{ github.run_attempt }}");
});

test("full CI verifies the PR head or the commit selected for manual dispatch", () => {
  const full = Object.values(jobs).filter(job => job.uses === "./.github/workflows/full-verification.yml");
  assert.equal(full.length, 1);
  assert.equal(full[0].if, "needs.route.outputs.mode == 'full'");
  assert.equal(full[0].with.head, "${{ github.event.pull_request.head.sha || github.sha }}");
  assert.equal(jobs.route.steps.find(step => step.uses?.startsWith("actions/checkout@")).with.ref, full[0].with.head);
});

test("draft and full CI each run one quality profile on the selected checkout", () => {
  const profiles = Object.values(jobs).flatMap(job =>
    (job.steps ?? []).filter(step => step.run?.includes("check-quality.mjs")).map(step => ({ job, step })));
  assert.equal(profiles.length, 1);
  const [{ job, step }] = profiles;
  assert.equal(job.if, "needs.route.outputs.mode != 'docs'");
  assert.equal(job.steps.find(s => s.uses?.startsWith("actions/checkout@")).with.ref, jobs.checks.with.head);
  assert.equal(step.if, "needs.route.outputs.mode == 'draft' || needs.route.outputs.mode == 'full'");
  assert.equal(step.env.PROFILE, "${{ needs.route.outputs.mode }}");
  assert.equal(step.run, 'node scripts/check-quality.mjs "$PROFILE"');
});

test("draft and full PR builds compare the selected resource pins with the PR base", () => {
  const { steps } = jobs.build;
  const check = steps.find(step => step.run?.includes("resource-updates.mjs"));
  assert.ok(check, "PR builds must check resource updates");
  assert.equal(check.if, "github.event_name == 'pull_request'");
  assert.equal(check.env.BASE_SHA, "${{ github.event.pull_request.base.sha }}");
  assert.equal(check.run, 'node scripts/resource-updates.mjs "$BASE_SHA"');
  const checkout = steps.find(step => step.uses?.startsWith("actions/checkout@"));
  assert.ok(steps.indexOf(checkout) < steps.indexOf(check));
  assert.equal(checkout.with["fetch-depth"], 0);
  assert.equal(checkout.with.submodules, "recursive");
});

test("the CI result requires all applicable jobs and lets documentation skip build, tests and packages", () => {
  // Use Git for Windows' Bash instead of the WSL launcher on PATH.
  const bash = process.platform === "win32"
    ? join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe")
    : "bash";
  const { needs, env, steps } = jobs.result;
  assert.equal(jobs.result.if, "${{ !cancelled() }}");
  for (const job of ["route", "build", "checks", "windows", "linux"]) assert.ok(needs.includes(job));
  function verdict(mode, build, checks, route = "success", packages = {}) {
    const values = {
      "${{ needs.route.outputs.mode }}": mode, "${{ needs.route.result }}": route,
      "${{ needs.build.result }}": build, "${{ needs.checks.result }}": checks,
      "${{ needs.route.outputs.windows }}": String(packages.windows ?? false),
      "${{ needs.route.outputs.linux }}": String(packages.linux ?? false),
      "${{ needs.windows.result }}": packages.windowsResult ?? "skipped",
      "${{ needs.linux.result }}": packages.linuxResult ?? "skipped",
    };
    const inputs = Object.fromEntries(Object.entries(env).map(([key, source]) => [key, values[source]]));
    const result = spawnSync(bash, ["-e", "-c", steps[0].run], {
      env: { ...process.env, ...inputs }, encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, "");
    return result.status;
  }
  assert.equal(verdict("full", "success", "success"), 0);
  assert.equal(verdict("docs", "skipped", "skipped"), 0);
  assert.equal(verdict("docs", "skipped", "skipped", "failure"), 1);
  for (const mode of ["draft", "main"]) {
    assert.equal(verdict(mode, "success", "skipped"), 0);
    assert.equal(verdict(mode, "failure", "skipped"), 1);
  }
  for (const result of ["failure", "skipped", "cancelled"]) {
    assert.equal(verdict("full", result, "success"), 1);
    assert.equal(verdict("full", "success", result), 1);
  }
  for (const platform of ["windows", "linux"]) {
    const other = platform === "windows" ? "linux" : "windows";
    assert.equal(verdict("full", "success", "success", "success", {
      [platform]: true, [platform + "Result"]: "success", [other + "Result"]: "skipped",
    }), 0);
    for (const result of ["failure", "skipped", "cancelled"]) {
      assert.equal(verdict("full", "success", "success", "success", {
        windows: true, linux: true, [platform + "Result"]: result, [other + "Result"]: "success",
      }), 1);
    }
  }
});

test("PR package verification checks the selected head and release verification always calls both platforms", () => {
  const release = load(readFileSync(".github/workflows/release-packages.yml", "utf8"));
  assert.ok(Object.hasOwn(release.on, "workflow_dispatch"));
  assert.equal(release.on.workflow_call.inputs.head.required, true);
  assert.ok(!release.concurrency?.["cancel-in-progress"]);
  for (const [platform, workflow] of [["windows", "windows-installers"], ["linux", "linux-appimage"]]) {
    const path = `.github/workflows/${workflow}.yml`;
    const reusable = load(readFileSync(path, "utf8"));
    assert.ok(Object.hasOwn(reusable.on, "workflow_call"));
    assert.ok(!Object.hasOwn(reusable.on, "pull_request"));
    assert.equal(jobs[platform].uses, "./" + path);
    assert.match(jobs[platform].if, new RegExp(`needs\\.route\\.outputs\\.${platform} == 'true'`));
    assert.equal(jobs[platform].with.head, jobs.checks.with.head);
    assert.equal(release.jobs[platform].uses, "./" + path);
    assert.equal(release.jobs[platform].if, undefined);
    assert.equal(release.jobs[platform].with.head, "${{ inputs.head || github.sha }}");
    const build = reusable.jobs.build;
    assert.equal(build.steps.find(step => step.uses?.startsWith("actions/checkout@")).with.ref,
      "${{ inputs.head || github.sha }}");
    assert.ok(build.steps.some(step => step.run?.includes("tests/packaged-updates.mjs")));
    if (platform === "windows") {
      assert.deepEqual(build.strategy.matrix.include.map(target => target.arch), ["x64", "arm64"]);
      assert.ok(build.steps.some(step => step.run?.includes("tests/windows-installer.ps1")));
    } else {
      assert.ok(build.steps.some(step => step.run?.includes("tests/linux-appimage.sh")));
    }
  }
});

function route(eventName, event, expected, cwd, packages) {
  const script = fileURLToPath(new URL("./ci-route.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, eventName], {
    cwd,
    input: JSON.stringify(event),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const outputs = Object.fromEntries(result.stdout.trim().split(/\r?\n/).map(line => line.split("=")));
  assert.equal(outputs.mode, expected);
  if (packages) {
    assert.deepEqual([outputs.windows, outputs.linux], packages.map(String));
  }
}

test("manual dispatch selects full verification", () => {
  route("workflow_dispatch", {}, "full", undefined, [true, true]);
});

test("a push to main selects a build", () => {
  route("push", { ref: "refs/heads/main" }, "main", undefined, [false, false]);
});

test("PR verification uses the complete diff and current draft state", (context) => {
  const cwd = mkdtempSync(join(tmpdir(), "tigerduck-ci-route-"));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", [
    "-c", "user.name=CI test", "-c", "user.email=ci-test@example.invalid", ...args,
  ], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (message) => {
    git("add", ".");
    git("commit", "--quiet", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const pr = (base, head, draft) => ({ pull_request: { base: { sha: base }, head: { sha: head }, draft } });

  git("init", "--quiet");
  const base = commit("Base");
  mkdirSync(join(cwd, "docs"));
  writeFileSync(join(cwd, "docs", "help.md"), "Help");
  const docs = commit("Documentation");
  route("pull_request", pr(base, docs, false), "docs", cwd, [false, false]);
  route("pull_request", pr(base, docs, true), "docs", cwd);

  writeFileSync(join(cwd, "README.en.md"), "English documentation");
  const english = commit("English README");
  route("pull_request", pr(docs, english, false), "docs", cwd, [false, false]);
  route("pull_request", pr(docs, english, true), "docs", cwd);

  writeFileSync(join(cwd, "runtime.js"), "export {};");
  const mixed = commit("Code and documentation together");
  route("pull_request", pr(base, mixed, true), "draft", cwd, [false, false]);
  route("pull_request", pr(base, mixed, false), "full", cwd, [true, true]);

  git("mv", "runtime.js", "docs/retired.md");
  const renamed = commit("Move runtime file under docs");
  route("pull_request", pr(mixed, renamed, false), "full", cwd, [true, true]);

  mkdirSync(join(cwd, "packaging"));
  writeFileSync(join(cwd, "packaging", "timetable-protocol.nsh"), "; NSIS resource");
  const windows = commit("Windows installer resource");
  route("pull_request", pr(renamed, windows, false), "full", cwd, [true, false]);

  writeFileSync(join(cwd, "packaging", "linux.yml"), "appId: linux");
  const linux = commit("Linux package config");
  route("pull_request", pr(windows, linux, false), "full", cwd, [false, true]);
  route("pull_request", pr(renamed, linux, false), "full", cwd, [true, true]);
  route("pull_request", pr(renamed, linux, true), "draft", cwd, [false, false]);

  mkdirSync(join(cwd, "scripts"));
  writeFileSync(join(cwd, "scripts", "build.mjs"), "export {};");
  const build = commit("Shared build script");
  route("pull_request", pr(linux, build, false), "full", cwd, [true, true]);

  mkdirSync(join(cwd, "packaging", "icons"));
  let previous = build;
  for (const path of ["LICENSE", "NOTICE", "name-abbr", "packaging/icons/256x256.png", "packaging/icon.ico"]) {
    writeFileSync(join(cwd, path), "Package resource");
    const resource = commit(path);
    route("pull_request", pr(previous, resource, false), "full", cwd, [true, path !== "packaging/icon.ico"]);
    previous = resource;
  }
});
