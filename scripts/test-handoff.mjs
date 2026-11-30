import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import console from "node:console";
import process from "node:process";

const usage = "npm run test:handoff -- [--list] <base-ref> tests/<feature>.spec.ts [...]";
const args = process.argv.slice(2);
const listOnly = args[0] === "--list";
if (listOnly) args.shift();
const [base, ...requested] = args;
if (!base || base.startsWith("-") || !requested.length || requested.some(path =>
  !/^tests\/[\w-]+\.spec\.ts$/.test(path) || !existsSync(path))) {
  throw new Error(usage);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const ancestor = git("merge-base", base, "HEAD").trim();
const names = ["--name-only", "--no-renames", "-z"];
const paths = [
  git("diff", ...names, ancestor, "HEAD"),
  git("diff", ...names, "--cached"),
  git("diff", ...names),
  git("ls-files", "--others", "--exclude-standard", "-z"),
].join("").split("\0");
const suites = new Set(requested);
// Shared DTOs imported by DesktopApi are part of the renderer contract too.
const boundary = "tests/renderer-boundary.spec.ts";
if (paths.some(path => path.startsWith("src/preload/") || path.startsWith("src/shared/") ||
  path === "src/renderer/desktop-api.d.ts")) {
  if (!existsSync(boundary)) throw new Error("Missing required suite: " + boundary);
  suites.add(boundary);
}

const selected = [...suites].sort();
console.log(selected.join("\n"));
if (!listOnly) {
  // npm test builds both Electron bundles before running Playwright.
  const result = spawnSync(process.execPath, [process.env.npm_execpath, "test", "--",
    "--forbid-only", "--no-deps", "--workers=2", ...selected],
  { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
