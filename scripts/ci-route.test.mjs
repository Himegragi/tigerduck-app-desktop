import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { URL, fileURLToPath } from "node:url";

function route(eventName, event, expected, cwd) {
  const script = fileURLToPath(new URL("./ci-route.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, eventName], {
    cwd,
    input: JSON.stringify(event),
    encoding: "utf8",
  });
  assert.equal(result.stdout.trim(), "mode=" + expected, result.stderr);
  assert.equal(result.status, 0, result.stderr);
}

test("manual dispatch selects full verification", () => {
  route("workflow_dispatch", {}, "full");
});

test("a push to main selects a build", () => {
  route("push", { ref: "refs/heads/main" }, "main");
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
  route("pull_request", pr(base, docs, false), "docs", cwd);
  route("pull_request", pr(base, docs, true), "docs", cwd);

  writeFileSync(join(cwd, "runtime.js"), "export {};");
  const mixed = commit("Code and documentation together");
  route("pull_request", pr(base, mixed, true), "draft", cwd);
  route("pull_request", pr(base, mixed, false), "full", cwd);
  route("pull_request", pr(base, mixed, true), "draft", cwd);
  route("pull_request", pr(base, mixed, false), "full", cwd);

  git("mv", "runtime.js", "docs/retired.md");
  const renamed = commit("Move runtime file under docs");
  route("pull_request", pr(mixed, renamed, false), "full", cwd);
});
