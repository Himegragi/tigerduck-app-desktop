import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import test from "node:test";
import { load } from "js-yaml";

test("only manual release requests can draft after fresh checks, full tests and every package", () => {
  const path = ".github/workflows/release-draft.yml";
  assert.ok(existsSync(path), "Missing manual draft workflow");
  const workflow = load(readFileSync(path, "utf8"));
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
  const { preflight, packages, tests, draft } = workflow.jobs;
  for (const [job, file] of [[packages, "release-packages"], [tests, "full-verification"]]) {
    assert.equal(job.needs, "preflight");
    assert.equal(job.uses, `./.github/workflows/${file}.yml`);
    assert.equal(job.with.head, "${{ github.sha }}");
  }
  assert.equal(packages.with.candidate, true);
  const builders = load(readFileSync(packages.uses, "utf8"));
  for (const platform of ["windows", "linux"]) {
    const call = builders.jobs[platform];
    assert.equal(call.with.candidate, "${{ inputs.candidate || false }}");
    const builder = load(readFileSync(call.uses, "utf8"));
    const steps = builder.jobs.build.steps;
    const record = steps.find(step => step.run?.includes("release-draft.mjs record"));
    assert.equal(record.if, "inputs.candidate");
    const upload = steps.find(step => step.uses?.startsWith("actions/upload-artifact@"));
    assert.ok(steps.indexOf(record) < steps.indexOf(upload));
    assert.ok(upload.with.path.includes(`artifacts/${platform}/provenance.json`));
    assert.ok(upload.with.name.includes("github.run_attempt"));
  }
  assert.deepEqual(draft.needs.sort(), ["packages", "tests"]);
  assert.equal(draft.permissions.contents, "write");
  for (const job of [preflight, draft]) {
    const checkout = job.steps.find(step => step.uses?.startsWith("actions/checkout@"));
    assert.equal(checkout.with["fetch-depth"], 0);
    assert.equal(checkout.with["persist-credentials"], false);
    const commands = job.steps.map(step => step.run).join("\n");
    assert.match(commands, /gh api --paginate --slurp .*releases/);
    assert.match(commands, /verify:release|release-draft.mjs prepare/);
  }
});

test("the draft receipt and provenance records are retained even when drafting fails", () => {
  const { draft } = load(readFileSync(".github/workflows/release-draft.yml", "utf8")).jobs;
  const prepare = draft.steps.findIndex(step => step.run?.includes("release-draft.mjs prepare"));
  const upload = draft.steps.find(step => step.uses?.startsWith("actions/upload-artifact@"));
  assert.ok(upload, "upload the release evidence");
  assert.ok(draft.steps.indexOf(upload) > prepare);
  assert.equal(upload.if, "always()");
  assert.deepEqual(upload.with.path.trim().split("\n"),
    ["${{ runner.temp }}/draft.json", "${{ runner.temp }}/packages/*/provenance.json"]);
  // The uploaded paths are where this job writes the receipt and downloads the packages.
  assert.match(draft.steps[prepare].run, /tee "\$RUNNER_TEMP\/draft\.json"/);
  const download = draft.steps.find(step => step.uses?.startsWith("actions/download-artifact@"));
  assert.equal(download.with.path, "${{ runner.temp }}/packages");
});

const script = resolve("scripts/release-draft.mjs");
const repository = "tigerduck-app/tigerduck-app-desktop";
const feed = `https://github.com/${repository}/releases/latest/download/`;
const targets = {
  "windows-x64": ["win-unpacked", "TigerDuck-Setup-1.0.0-x64.exe", "latest-x64.yml"],
  "windows-arm64": ["win-arm64-unpacked", "TigerDuck-Setup-1.0.0-arm64.exe", "latest-arm64.yml"],
  "linux-x64": ["linux-unpacked", "TigerDuck-1.0.0-linux-x86_64.AppImage", "latest-linux.yml"],
};
const hash = (bytes, algorithm = "sha256") => createHash(algorithm).update(bytes)
  .digest(algorithm === "sha256" ? "hex" : "base64");

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "draft-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|GH_|GITHUB_)/i.test(key)));
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(cwd, "empty-config"),
    GIT_AUTHOR_NAME: "Fixture", GIT_COMMITTER_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: "2", RELEASE_TAG: "v1.0.0",
  });
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(cwd, "docs/releases"), { recursive: true });
  writeFileSync(join(cwd, "package.json"), '{"version":"1.0.0"}');
  writeFileSync(join(cwd, "docs/releases/v1.0.0.md"), "Reviewed notes for this candidate.");
  for (const os of ["windows", "linux"]) {
    writeFileSync(join(cwd, `docs/releases/${os}-download.zh-TW.md`),
      `Install ${os} <版本> from https://github.com/${repository}/releases`);
  }
  git("add", ".");
  git("commit", "-qm", "Fixture");
  env.REVIEWED_SHA = env.GITHUB_SHA = git("rev-parse", "HEAD");
  function run(...args) {
    const result = spawnSync(process.execPath, ["--import", "./mock-draft-api.mjs", script, ...args], { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    return result;
  }
  function build(target, url = feed, link = `https://github.com/${repository}/issues`) {
    const [unpacked, name, manifest] = targets[target];
    const dir = join(cwd, "artifacts", target.split("-")[0]);
    const resources = join(dir, unpacked, "resources");
    mkdirSync(resources, { recursive: true });
    const channel = target === "linux-x64" ? "latest" : manifest.slice(0, -4);
    writeFileSync(join(resources, "app-update.yml"), `provider: generic\nchannel: ${channel}\nurl: ${url}\n`);
    writeFileSync(join(resources, "app.asar"), `const feedback = "${link}";`);
    writeFileSync(join(dir, name), target);
    if (name.endsWith(".exe")) writeFileSync(join(dir, name + ".blockmap"), "blocks for " + target);
    const sha512 = hash(target, "sha512");
    writeFileSync(join(dir, manifest), [
      "version: 1.0.0", "files:", `  - url: ${name}`, `    sha512: ${sha512}`, `    size: ${target.length}`,
      `path: ${name}`, `sha512: ${sha512}`,
    ].join("\n"));
    return dir;
  }
  copyFileSync("scripts/mock-draft-api.mjs", join(cwd, "mock-draft-api.mjs"));
  return { cwd, env, run, build };
}

test("build evidence binds each candidate file to the checkout, run, target and updater feed", t => {
  const { build, run, env } = fixture(t);
  const target = "windows-arm64";
  const dir = build(target, "https://example.invalid/obsolete/");
  const rejected = run("record", target);
  assert.match(rejected.stderr, /app-update.yml.*feed/);
  assert.equal(rejected.status, 1);
  assert.ok(!existsSync(join(dir, "provenance.json")));
  build(target);
  const result = run("record", target);
  assert.equal(result.status, 0, result.stderr);
  const record = JSON.parse(readFileSync(join(dir, "provenance.json")));
  assert.equal(record.sha, env.REVIEWED_SHA);
  assert.equal(record.target, target);
  assert.equal(record.run, "42");
  assert.equal(record.attempt, "2");
  assert.equal(record.feed, feed);
  assert.equal(record.files["TigerDuck-Setup-1.0.0-arm64.exe.blockmap"], hash("blocks for windows-arm64"));
});

test("a package that still links to the personal repository is not recorded", t => {
  const { build, run } = fixture(t);
  const dir = build("linux-x64", feed, "https://github.com/Himegragi/tigerduck-app-desktop/issues");
  const rejected = run("record", "linux-x64");
  assert.match(rejected.stderr, /personal repository address in the linux-x64 app/);
  assert.equal(rejected.status, 1);
  assert.ok(!existsSync(join(dir, "provenance.json")));
});

function candidate(t) {
  const { cwd, env, run, build } = fixture(t);
  const packages = join(cwd, "packages");
  const artifact = target => join(packages, "candidate-2-" + target);
  const names = [];
  for (const [target, [, name, manifest]] of Object.entries(targets)) {
    const dir = build(target);
    const result = run("record", target);
    assert.equal(result.status, 0, result.stderr);
    mkdirSync(artifact(target), { recursive: true });
    const files = [name, manifest];
    if (name.endsWith(".exe")) files.push(name + ".blockmap");
    names.push(...files);
    for (const file of [...files, "provenance.json"]) {
      copyFileSync(join(dir, file), join(artifact(target), file));
    }
  }
  const history = join(cwd, "history.json");
  writeFileSync(history, "[[]]");
  env.GH_TOKEN = "fixture";
  const requests = join(cwd, "requests");
  const prepare = () => run("prepare", packages, history);
  const draft = () => JSON.parse(readFileSync(join(cwd, "draft.json")));
  return { env, draft, names, history, requests, prepare, artifact };
}

test("a successful draft uploads exactly eight assets and retains the reviewed text, source and checksums", t => {
  const { prepare, draft, requests, names, env } = candidate(t);
  const result = prepare();
  assert.equal(result.status, 0, result.stderr);
  const release = draft();
  assert.equal(release.target_commitish, env.REVIEWED_SHA);
  assert.equal(release.tag_name, "v1.0.0");
  assert.equal(release.draft, true);
  assert.equal(release.make_latest, "false");
  assert.match(release.body, /Reviewed notes for this candidate/);
  assert.match(release.body, /Install windows 1.0.0/);
  assert.match(release.body, /Install linux 1.0.0/);
  assert.ok(release.body.includes(`https://github.com/${repository}/tree/${env.REVIEWED_SHA}`));
  assert.ok(release.body.includes(`https://github.com/${repository}/blob/${env.REVIEWED_SHA}/docs/build-from-source.md`));
  assert.deepEqual(release.assets.map(asset => asset.name).sort(), names.sort());
  assert.equal(readFileSync(requests, "utf8").match(/^POST /gm).length, 9);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.sha, env.REVIEWED_SHA);
  assert.equal(receipt.url, release.html_url);
  assert.equal(receipt.assets.length, 8);
  assert.equal(receipt.assets.find(file => file.name === "TigerDuck-Setup-1.0.0-x64.exe").digest,
    "sha256:" + hash("windows-x64"));
});

function refused(candidate, reason) {
  const { status, stderr, stdout } = candidate.prepare();
  assert.equal(status, 1, stdout);
  assert.match(stderr, reason);
  assert.equal(stdout, "");
  assert.ok(!existsSync(candidate.requests), "No GitHub write before successful validation");
}

test("missing, mixed-commit, stale or damaged artifacts stop before any draft write", t => {
  const files = candidate(t);
  const dir = files.artifact("windows-arm64");
  const blockmap = join(dir, "TigerDuck-Setup-1.0.0-arm64.exe.blockmap");
  const evidence = join(dir, "provenance.json");
  const record = JSON.parse(readFileSync(evidence));
  rmSync(blockmap);
  refused(files, /arm64.exe.blockmap/);
  writeFileSync(blockmap, "blocks for windows-arm64");
  for (const [field, value] of [["sha", "a".repeat(40)], ["run", "41"], ["attempt", "1"], ["target", "linux-x64"]]) {
    writeFileSync(evidence, JSON.stringify({ ...record, [field]: value }));
    refused(files, new RegExp(`windows-arm64.*${field}`));
  }
  writeFileSync(evidence, JSON.stringify(record));
  writeFileSync(blockmap, "damaged blockmap");
  refused(files, /checksum.*arm64.exe.blockmap/i);
  writeFileSync(blockmap, "blocks for windows-arm64");
  writeFileSync(join(dir, "latest-x64.yml"), "unexpected");
  refused(files, /unexpected.*latest-x64.yml/i);
});

test("the lower-version internal test package never reaches a draft", t => {
  const files = candidate(t);
  const dir = files.artifact("windows-x64");
  // What a --config.extraMetadata.version=0.9.0 build produces, mixed into the candidate artifact.
  writeFileSync(join(dir, "TigerDuck-Setup-0.9.0-x64.exe"), "lower version");
  refused(files, /unexpected file TigerDuck-Setup-0\.9\.0-x64\.exe/i);
  rmSync(join(dir, "TigerDuck-Setup-0.9.0-x64.exe"));
  // Renaming it to the candidate's file names leaves its manifest naming the lower version.
  const manifest = join(dir, "latest-x64.yml");
  const lower = readFileSync(manifest, "utf8").replace("version: 1.0.0", "version: 0.9.0");
  writeFileSync(manifest, lower);
  const evidence = join(dir, "provenance.json");
  const record = JSON.parse(readFileSync(evidence));
  record.files["latest-x64.yml"] = hash(lower);
  writeFileSync(evidence, JSON.stringify(record));
  refused(files, /latest-x64.yml.*version/);
});

test("a manifest must describe the exact package even when its own build checksum matches", t => {
  const files = candidate(t);
  const dir = files.artifact("linux-x64");
  const manifest = join(dir, "latest-linux.yml");
  const evidence = join(dir, "provenance.json");
  const record = JSON.parse(readFileSync(evidence));
  const original = readFileSync(manifest, "utf8");
  for (const [key, value] of [
    ["sha512", "incorrect"], ["version", "1.0.1"], ["size", "1"], ["url", "wrong.AppImage"], ["path", "wrong.AppImage"],
  ]) {
    const changed = original.replace(new RegExp(key + ": .*"), key + ": " + value);
    writeFileSync(manifest, changed);
    record.files["latest-linux.yml"] = hash(changed);
    writeFileSync(evidence, JSON.stringify(record));
    refused(files, /latest-linux.yml.*TigerDuck-1.0.0-linux-x86_64.AppImage/);
  }
});

test("incomplete uploads stop handoff and reruns only inspect an existing draft", t => {
  const { env, prepare, requests, draft, history } = candidate(t);
  env.INCOMPLETE = "yes";
  const incomplete = prepare();
  assert.equal(incomplete.status, 1, incomplete.stdout);
  assert.match(incomplete.stderr, /draft.*latest-linux.yml/i);
  assert.equal(incomplete.stdout, "");
  writeFileSync(history, JSON.stringify([[draft()]]));
  assert.match(prepare().stderr, /draft.*latest-linux.yml/i);
  delete env.INCOMPLETE;
  const retry = prepare();
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(JSON.parse(retry.stdout).url, draft().html_url);
  env.WRONG_DIGEST = "yes";
  assert.match(prepare().stderr, /draft.*checksum.*x64.exe/i);
  delete env.WRONG_DIGEST;
  env.PUBLISHED = "yes";
  assert.match(prepare().stderr, /draft/i);
  const log = readFileSync(requests, "utf8");
  assert.equal(log.match(/^POST /gm).length, 9);
  assert.doesNotMatch(log, /^(?!POST |GET ).+/m);
});

test("updated history, request or repository cannot reuse an earlier successful release check", t => {
  const files = candidate(t);
  const { history, env } = files;
  env.GITHUB_REPOSITORY = "other/tigerduck-app-desktop";
  refused(files, /transferred desktop repository/);
  env.GITHUB_REPOSITORY = repository;
  env.RELEASE_TAG = "v1.0.1";
  refused(files, /use tag v1.0.0/);
  env.RELEASE_TAG = "v1.0.0";
  writeFileSync(history, "[]");
  refused(files, /Refresh release history/);
  writeFileSync(history, JSON.stringify([[], [{ tag_name: "v1.0.0", draft: false, prerelease: false }]]));
  refused(files, /higher than v1.0.0/);
});
