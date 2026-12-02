import { execFileSync } from "node:child_process";
import console from "node:console";
import { lstatSync, realpathSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const scores = "tests/scores.spec.ts";
const timetable = "tests/timetable.spec.ts";
const boundary = "tests/renderer-boundary.spec.ts";
const dependencies = new Map([
  ["src/shared/desktop-api.ts", [boundary]],
  ["src/main/school/transcript.ts", [scores, timetable]],
  ["src/main/school/school-forms.ts", [
    scores, timetable, "tests/information-system.spec.ts", "tests/timetable-link-login.spec.ts", "tests/school-login.spec.ts",
    "tests/school-password.spec.ts", "tests/course-downloads.spec.ts", "tests/moodle-forums.spec.ts",
  ]],
  ["tests/fixtures/transcript-rankings.ts", [scores]],
]);

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: Infinity });
}

function gitFields(...args) {
  return git(...args).split("\0").slice(0, -1);
}

function changes(revisions, includeUntracked = false) {
  // Inspect gitlink changes without recursing into dirty submodule worktrees.
  const fields = gitFields("diff", "--name-status", "-z", "--no-renames",
    "--ignore-submodules=dirty", ...revisions, "--");
  const changes = new Map();
  for (let index = 0; index < fields.length; index += 2) {
    changes.set(fields[index + 1], fields[index]);
  }
  if (includeUntracked) {
    for (const path of gitFields("ls-files", "-z", "--others", "--exclude-standard")) {
      changes.set(path, "A");
    }
  }
  return changes;
}

function requestedState({ staged, range }) {
  if (staged) {
    return {
      changed: changes(["--cached"]),
      inventory: gitFields("ls-files", "-z", "--cached", "--", "tests/"),
      checkoutDiff: [],
      label: "the index",
    };
  }
  if (range !== undefined) {
    const match = /^(.+?)\.{2,3}(.+)$/.exec(range);
    if (!match) throw new Error("Supply a Git revision range with both endpoints, such as main...HEAD.");
    const target = git("rev-parse", "--verify", "--end-of-options", match[2] + "^{commit}").trim();
    return {
      changed: changes(["--end-of-options", range]),
      inventory: gitFields("ls-tree", "-rz", "--name-only", target, "--", "tests/"),
      checkoutDiff: [target],
      label: `the range endpoint (${match[2]})`,
    };
  }
  const changed = changes(["HEAD"], true);
  const deleted = new Set(gitFields("ls-files", "-z", "--deleted", "--", "tests/"));
  return {
    changed,
    inventory: gitFields("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "tests/")
      .filter(path => !deleted.has(path)),
    label: "the working tree",
  };
}

function isDocumentation(path) {
  return path.startsWith("docs/") || /^[^/]+\.md$/i.test(path);
}

function selectSpecs({ changed, inventory }) {
  const available = new Set(inventory);
  const specs = new Set();
  const uncovered = [];
  for (const [path, status] of changed) {
    if (isDocumentation(path)) continue;
    const directSpec = /^tests\/(?!contracts\/).+\.spec\.ts$/.test(path);
    const mapped = directSpec ? [path] :
      path.startsWith("src/preload/") ? [boundary] : dependencies.get(path) ?? [];
    const runnable = mapped.filter(spec => available.has(spec) && !(spec === path && /^(D|U)$/.test(status)));
    for (const spec of runnable) specs.add(spec);
    if (!runnable.length || runnable.length !== mapped.length || status === "U") uncovered.push(path);
  }
  return { specs: [...specs].sort(), uncovered: uncovered.sort() };
}

export function testCommand(files, { platform, node, npm }) {
  const args = [
    npm, "test", "--", "--forbid-only", "--no-deps", "--workers=1",
    ...files.map(file => `/^${RegExp.escape(platform === "win32" ? file.replaceAll("\\", "/") : file)}$/`),
  ];
  return platform === "linux" ? ["bash", "scripts/verify-linux.sh", node, ...args] : [node, ...args];
}

function main() {
  const { values } = parseArgs({
    options: { staged: { type: "boolean" }, range: { type: "string" }, list: { type: "boolean" } },
  });
  if (values.staged && values.range !== undefined) throw new Error("Choose either --staged or --range.");

  const state = requestedState(values);
  const { specs, uncovered } = selectSpecs(state);
  if (specs.length) console.log(specs.join("\n"));
  if (uncovered.length) {
    const fullTest = process.platform === "linux" ? "bash scripts/verify-linux.sh npm test" : "npm test";
    console.error(`Changes without complete affected-test coverage:\n${uncovered.join("\n")}\nRun ${fullTest} for the full desktop suite.`);
  } else if (!specs.length) {
    console.log("No affected desktop specs.");
  }
  if (values.list) return;
  if (uncovered.length) process.exitCode = 1;
  if (!specs.length) return;
  if (!process.env.npm_execpath) throw new Error("Run this command through npm: npm run test:affected -- [options].");

  const missing = specs.filter(spec => !lstatSync(spec, { throwIfNoEntry: false })?.isFile());
  if (missing.length) {
    throw new Error(`Selected specs are missing or are not regular files in this checkout:\n${missing.join("\n")}\nRestore or check out the requested files before running tests.`);
  }
  if (state.checkoutDiff) {
    const different = [...changes(state.checkoutDiff, true).keys()].filter(path => !isDocumentation(path)).sort();
    if (different.length) {
      throw new Error(`Tests run from the working tree, which differs from ${state.label}:\n${different.join("\n")}\nAlign the checkout with the requested state, use the working-tree mode, or add --list.`);
    }
  }

  console.log(`Running selected specs from the working tree (selection from ${state.label}).`);
  // Skip the automatic drag teardown and use one worker to prevent Electron window interference.
  const [program, ...args] = testCommand(specs.map(spec => realpathSync(spec)), {
    platform: process.platform, node: process.execPath, npm: process.env.npm_execpath,
  });
  execFileSync(program, args, { stdio: "inherit" });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
