import { execFileSync, spawnSync } from "node:child_process";
import console from "node:console";
import { statSync } from "node:fs";
import process from "node:process";
import { cleanHead } from "./verification.mjs";

const usage = "npm run test:handoff -- [--list | --dev] <base-ref> tests/<feature>.spec.ts [...]";
const boundary = "tests/renderer-boundary.spec.ts";
const boundaryFiles = [
  "src/main/desktop-windows.ts",
  "src/main/renderer-session.ts",
  "src/renderer/desktop-api.d.ts",
];
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const isFile = path => statSync(path, { throwIfNoEntry: false })?.isFile();

function selectSuites(base, head, requested, includeDirtyPaths) {
  const ancestor = git("merge-base", base, head).trim();
  const names = ["--name-only", "--no-renames", "-z"];
  const changes = [git("diff", ...names, ancestor, head)];
  if (includeDirtyPaths) {
    changes.push(git("diff", ...names, "--cached"), git("diff", ...names),
      git("ls-files", "--others", "--exclude-standard", "-z"));
  }
  const paths = changes.join("").split("\0");
  const suites = new Set(requested);
  // Shared DTOs imported by DesktopApi are part of the renderer contract too.
  if (paths.some(path => path.startsWith("src/preload/") || path.startsWith("src/shared/") ||
    boundaryFiles.includes(path))) {
    if (!isFile(boundary)) throw new Error("Missing required suite: " + boundary);
    suites.add(boundary);
  }
  return [...suites].sort();
}

function main() {
  const args = process.argv.slice(2);
  const listOnly = args[0] === "--list";
  const dev = args[0] === "--dev";
  if (listOnly || dev) args.shift();
  const [base, ...requested] = args;
  if (!base || base.startsWith("-") || !requested.length || requested.some(path =>
    !/^tests\/[\w-]+\.spec\.ts$/.test(path) || !isFile(path))) {
    throw new Error(usage);
  }

  const npm = process.env.npm_execpath;
  if (!listOnly && !npm) throw new Error("Start handoff tests using " + usage + ".");
  const evidence = !listOnly && !dev;
  const head = evidence ? cleanHead() : git("rev-parse", "HEAD").trim();
  const selected = selectSuites(base, head, requested, !evidence);
  if (evidence) {
    const tracked = new Set(git("ls-tree", "--name-only", "-z", head, "--", ...selected).split("\0"));
    for (const suite of selected) {
      if (!tracked.has(suite)) throw new Error("Handoff evidence requires a suite tracked at HEAD: " + suite);
    }
  }
  console.log(selected.join("\n"));
  if (listOnly) return;

  console.log(evidence ? "Testing commit " + head : "Development run (no handoff evidence).");
  // npm test builds both Electron bundles before running Playwright.
  const result = spawnSync(process.execPath, [npm, "test", "--",
    "--config=playwright.handoff.config.ts", "--forbid-only", "--workers=2"], {
    env: { ...process.env, TIGERDUCK_HANDOFF_SUITES: selected.join("\n") },
    stdio: "inherit",
  });
  if (evidence) {
    try {
      if (cleanHead() !== head) throw new Error("HEAD no longer matches " + head + ".");
    } catch (error) {
      throw new Error("Checkout changed during handoff testing. " + error.message, { cause: error });
    }
  }
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  if (evidence && result.status === 0) console.log("Handoff passed for commit " + head);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
