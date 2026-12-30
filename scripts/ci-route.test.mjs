import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { URL, fileURLToPath } from "node:url";
import { load } from "js-yaml";

const { jobs, on, concurrency } = load(readFileSync(".github/workflows/ci.yml", "utf8"));
// Use Git for Windows' Bash instead of the WSL launcher on PATH.
const bash = process.platform === "win32"
  ? join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe")
  : "bash";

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

test("full CI ends in a readiness verdict over both platform records", () => {
  const { platform, readiness } = load(readFileSync(jobs.checks.uses, "utf8")).jobs;
  assert.ok(platform.steps.some(step => step.run?.includes("npm run verify:ci")));
  assert.ok(readiness, "full verification needs its readiness job");
  assert.equal(readiness.needs, "platform");
  assert.equal(readiness.if, undefined);
  const verdict = readiness.steps.find(step => step.run?.includes("verify:ready"));
  assert.ok(verdict, "readiness must run the shared verdict");
  assert.equal(verdict.run, 'npm run verify:ready -- "$RUNNER_TEMP/desktop-evidence" "$VERIFY_HEAD"');
  assert.equal(verdict.env.VERIFY_HEAD, "${{ inputs.head }}");
  assert.equal(verdict.if, undefined);
  for (const item of [readiness, verdict]) assert.equal(item["continue-on-error"], undefined);
});

test("full CI verifies the PR head or the commit selected for manual dispatch", () => {
  const full = Object.values(jobs).filter(job => job.uses === "./.github/workflows/full-verification.yml");
  assert.equal(full.length, 1);
  assert.equal(full[0].if, "needs.route.outputs.mode == 'full'");
  assert.equal(full[0].with.head, "${{ github.event.pull_request.head.sha || github.sha }}");
  assert.equal(jobs.route.steps.find(step => step.uses?.startsWith("actions/checkout@")).with.ref, full[0].with.head);
});

test("CI starts for main pushes, manual dispatch and every PR event that changes what to verify", () => {
  assert.deepEqual(Object.keys(on).sort(), ["pull_request", "push", "workflow_dispatch"]);
  assert.deepEqual(on.push, { branches: ["main"] });
  assert.deepEqual(Object.keys(on.pull_request), ["types"]);
  assert.deepEqual([...on.pull_request.types].sort(),
    ["converted_to_draft", "edited", "opened", "ready_for_review", "reopened", "synchronize"]);
});

test("a newer run cancels only the older run of the same PR", () => {
  assert.deepEqual(concurrency, {
    group: "ci-${{ github.event_name == 'pull_request' && " +
      "(github.event.action != 'edited' || github.event.changes.base) && " +
      "format('pr-{0}', github.event.pull_request.number) || format('run-{0}', github.run_id) }}",
    "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
  });
});

test("a push to main runs the production build", () => {
  const build = jobs.build.steps.find(step => step.run === "npm run build");
  assert.ok(build, "main must be built");
  assert.equal(build.if, "needs.route.outputs.mode == 'main'");
});

test("draft and full CI each run one quality profile on the selected checkout", () => {
  const profiles = Object.values(jobs).flatMap(job =>
    (job.steps ?? []).filter(step => step.run?.includes("check-quality.mjs")).map(step => ({ job, step })));
  assert.equal(profiles.length, 1);
  const [{ job, step }] = profiles;
  assert.equal(job.if, "needs.route.outputs.mode != 'docs'");
  assert.equal(job.steps.find(s => s.uses?.startsWith("actions/checkout@")).with.ref, jobs.checks.with.head);
  assert.equal(step.if, "${{ !cancelled() && (needs.route.outputs.mode == 'draft' || needs.route.outputs.mode == 'full') }}");
  assert.equal(step.env.PROFILE, "${{ needs.route.outputs.mode }}");
  assert.equal(step.run, 'node scripts/check-quality.mjs "$PROFILE"');
});

test("draft and full PR builds compare the selected resource pins with the PR base", () => {
  const { steps } = jobs.build;
  const check = steps.find(step => step.run?.includes("resource-updates.mjs"));
  assert.ok(check, "PR builds must check resource updates");
  assert.equal(check.if, "${{ !cancelled() && github.event_name == 'pull_request' }}");
  assert.equal(check.env.BASE_SHA, "${{ github.event.pull_request.base.sha }}");
  assert.equal(check.run, 'node scripts/resource-updates.mjs "$BASE_SHA"');
  const checkout = steps.find(step => step.uses?.startsWith("actions/checkout@"));
  assert.ok(steps.indexOf(checkout) < steps.indexOf(check));
  assert.equal(checkout.with["fetch-depth"], 0);
  assert.equal(checkout.with.submodules, "recursive");
});

function ciVerdict(mode, build, checks, route = "success", packages = {}) {
  const { env, steps } = jobs.result;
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

test("a failed early check still runs the later checks and cannot turn the CI result green", () => {
  const { steps } = jobs.build;
  const commands = [
    "node scripts/check-translations.mjs",
    'node scripts/resource-updates.mjs "$BASE_SHA"',
    'node scripts/check-quality.mjs "$PROFILE"',
  ];
  assert.deepEqual(steps.map(step => step.run).filter(run => commands.includes(run)), commands);
  for (const item of [jobs.build, ...steps, jobs.result, ...jobs.result.steps]) {
    assert.equal(item["continue-on-error"], undefined, "a failure must stay a failure");
  }
  for (const failing of commands) {
    // GitHub skips the steps after a failure unless their condition asks to run anyway.
    let result = "success";
    const ran = [];
    for (const step of steps.filter(step => commands.includes(step.run))) {
      if (result === "failure" && !step.if?.includes("!cancelled()")) continue;
      ran.push(step.run);
      if (step.run === failing) result = "failure";
    }
    assert.deepEqual(ran, commands, `${failing} failed`);
    for (const mode of ["draft", "full"]) assert.equal(ciVerdict(mode, result, "success"), 1);
  }
});

test("the CI result requires all applicable jobs and lets documentation skip build, tests and packages", () => {
  const { needs } = jobs.result;
  for (const job of ["route", "build", "checks", "windows", "linux"]) assert.ok(needs.includes(job));
  assert.equal(ciVerdict("full", "success", "success"), 0);
  assert.equal(ciVerdict("docs", "skipped", "skipped"), 0);
  assert.equal(ciVerdict("docs", "skipped", "skipped", "failure"), 1);
  for (const mode of ["draft", "main"]) {
    assert.equal(ciVerdict(mode, "success", "skipped"), 0);
    assert.equal(ciVerdict(mode, "failure", "skipped"), 1);
  }
  for (const result of ["failure", "skipped", "cancelled"]) {
    assert.equal(ciVerdict("full", result, "success"), 1);
    assert.equal(ciVerdict("full", "success", result), 1);
  }
  for (const platform of ["windows", "linux"]) {
    const other = platform === "windows" ? "linux" : "windows";
    assert.equal(ciVerdict("full", "success", "success", "success", {
      [platform]: true, [platform + "Result"]: "success", [other + "Result"]: "skipped",
    }), 0);
    for (const result of ["failure", "skipped", "cancelled"]) {
      assert.equal(ciVerdict("full", "success", "success", "success", {
        windows: true, linux: true, [platform + "Result"]: result, [other + "Result"]: "success",
      }), 1);
    }
  }
});

test("a cancelled run ends in a failing CI result while a metadata edit reports none", () => {
  // A skipped job satisfies a required check, so cancellation must not skip this one.
  // Outside cancellation it follows the route job, so a metadata edit still leaves CI result alone.
  assert.equal(jobs.result.if, "${{ always() && (" + jobs.route.if + ") }}");
  const guard = jobs.result.steps.find(step => step.if === "cancelled()");
  assert.ok(guard, "a cancelled run must fail even when every job had already succeeded");
  const stopped = spawnSync(bash, ["-e", "-c", guard.run], { encoding: "utf8" });
  assert.ifError(stopped.error);
  assert.equal(stopped.status, 1, stopped.stderr);
  assert.equal(ciVerdict("", "skipped", "skipped", "cancelled"), 1);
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

test("only reviewed manual releases in the organization select the configured Windows 11 x64 runner", () => {
  const release = load(readFileSync(".github/workflows/release-draft.yml", "utf8"));
  const { preflight } = release.jobs;
  const config = preflight.steps.find(step => step.env?.WINDOWS_11_X64_RUNNER);
  assert.ok(config, "check the Windows 11 x64 runner configuration before scheduling release jobs");
  assert.equal(config.env.WINDOWS_11_X64_RUNNER, "${{ vars.WINDOWS_11_X64_RUNNER }}");
  for (const label of ["", " ", "approved-desktop-x64"]) {
    const check = spawnSync(bash, ["-e", "-c", config.run], {
      env: { ...process.env, WINDOWS_11_X64_RUNNER: label }, encoding: "utf8",
    });
    assert.ifError(check.error);
    if (label.trim()) assert.equal(check.status, 0, check.stderr);
    else {
      assert.equal(check.status, 1);
      assert.match(check.stdout + check.stderr, /WINDOWS_11_X64_RUNNER.*Windows 11 x64/);
    }
  }

  const windows = load(readFileSync(jobs.windows.uses, "utf8"));
  assert.equal(windows.on.workflow_call.inputs.candidate.default, false);
  assert.equal(jobs.windows.with.candidate, undefined);
  const { build } = windows.jobs;
  assert.equal(build.if, "inputs.candidate != true || (github.event_name == 'workflow_dispatch' && " +
    "github.repository == 'tigerduck-app/tigerduck-app-desktop' && github.event.inputs.reviewed_sha == github.sha && inputs.head == github.sha)");
  assert.equal(build["runs-on"], "${{ matrix.runner }}");
  assert.deepEqual(build.strategy.matrix.include, [
    { arch: "x64", runner: "${{ !inputs.candidate && 'windows-2025' || vars.WINDOWS_11_X64_RUNNER }}" },
    { arch: "arm64", runner: "windows-11-arm" },
  ]);
});

test("Windows candidates reject Server, Windows 10 and non-native runners before checkout", () => {
  const { steps } = load(readFileSync(jobs.windows.uses, "utf8")).jobs.build;
  const guard = steps[0];
  assert.equal(guard.if, "inputs.candidate", "check the candidate host before checkout");
  assert.equal(guard.env.TARGET_ARCH, "${{ matrix.arch }}");
  assert.equal(guard.shell, "pwsh");
  assert.match(guard.run, /Get-CimInstance Win32_OperatingSystem/);
  assert.match(guard.run, /RuntimeInformation\]::OSArchitecture/);
  if (process.platform !== "win32") return;

  const native = process.arch;
  for (const [caption, product, build, target, status] of [
    ["Windows 11 Pro", 1, 26100, native, 0],
    ["Windows Server 2025", 3, 26100, native, 1],
    ["Windows 10 Pro", 1, 19045, native, 1],
    ["Windows 11 Pro", 1, 26100, native === "x64" ? "arm64" : "x64", 1],
  ]) {
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
      function Get-CimInstance {
        [pscustomobject]@{ Caption = '${caption}'; ProductType = ${product}; BuildNumber = ${build} }
      }
      ${guard.run}`], {
      encoding: "utf8", env: { ...process.env, RUNNER_OS: "Windows", TARGET_ARCH: target },
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    if (status) assert.match(result.stderr, /native Windows 11/);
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

function repository(context) {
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
  return { cwd, git, commit, pr, base };
}

test("PR retargets reroute the same head while metadata edits leave the active result alone", context => {
  const { cwd, commit, pr, base } = repository(context);
  writeFileSync(join(cwd, "runtime.js"), "export {};");
  const oldBase = commit("Runtime change on former target");
  writeFileSync(join(cwd, "README.md"), "Help");
  const head = commit("Documentation");
  route("pull_request", pr(oldBase, head, false), "docs", cwd, [false, false]);
  const changes = { base: { ref: { from: "previous" }, sha: { from: oldBase } } };
  route("pull_request", { action: "edited", changes, ...pr(base, head, false) }, "full", cwd, [true, true]);
  route("pull_request", { action: "edited", changes, ...pr(base, head, true) }, "draft", cwd, [false, false]);

  assert.ok(on.pull_request.types.includes("edited"), "subscribe to base edits");
  const relevant = "github.event.action != 'edited' || github.event.changes.base";
  assert.equal(jobs.route.if, relevant);
  assert.ok(concurrency.group.includes(`github.event_name == 'pull_request' && (${relevant}) && format('pr-{0}', github.event.pull_request.number) || format('run-{0}', github.run_id)`));
  assert.ok(jobs.result.name.includes("github.event.action == 'edited' && !github.event.changes.base && 'PR metadata edit'"));
});

test("acceptance screenshots count as documentation without hiding shared package inputs", context => {
  const { cwd, commit, pr, base } = repository(context);
  for (const phase of ["before", "after"]) {
    const dir = join(cwd, "docs/acceptance/237/240", phase);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "desktop.png"), "Screenshot");
  }
  const screenshot = commit("Acceptance screenshot");
  route("pull_request", pr(base, screenshot, false), "docs", cwd, [false, false]);
  route("pull_request", pr(base, screenshot, true), "docs", cwd, [false, false]);

  for (const path of ["docs/acceptance/237/240/icon.png", "docs/acceptance/237/240/data.json", "docs/icon.png"]) {
    writeFileSync(join(cwd, path), "Shared resource");
    const resource = commit(path);
    route("pull_request", pr(screenshot, resource, false), "full", cwd, [true, true]);
    route("pull_request", pr(base, resource, false), "full", cwd, [true, true]);
    rmSync(join(cwd, path));
  }
});

test("PR verification uses the complete diff and current draft state", (context) => {
  const { cwd, git, commit, pr, base } = repository(context);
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
