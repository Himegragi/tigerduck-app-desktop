import { execFileSync } from "node:child_process";
import console from "node:console";
import { existsSync } from "node:fs";
import process from "node:process";
import { parseArgs } from "node:util";

function gitPaths(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: Infinity }).split("\0").filter(Boolean);
}

function changedPaths({ staged, range }) {
  const diff = ["diff", "--name-only", "-z", "--no-renames"];
  if (staged) return gitPaths([...diff, "--cached", "--"]);
  if (range !== undefined) {
    if (!range.includes("..")) throw new Error("Supply a Git revision range such as main...HEAD.");
    return gitPaths([...diff, "--end-of-options", range, "--"]);
  }
  return [
    ...gitPaths([...diff, "HEAD", "--"]),
    ...gitPaths(["ls-files", "--others", "--exclude-standard", "-z"]),
  ];
}

function affectedSpecs(paths) {
  const specs = new Set(paths.filter(path =>
    /^tests\/(?!contracts\/).+\.spec\.ts$/.test(path) && existsSync(path)));
  if (paths.some(path => path.startsWith("src/preload/") || path === "src/shared/desktop-api.ts")) {
    specs.add("tests/renderer-boundary.spec.ts");
  }
  if (paths.includes("src/main/school/transcript.ts") || paths.includes("tests/fixtures/transcript-rankings.ts")) {
    specs.add("tests/scores.spec.ts");
  }
  return [...specs].sort();
}

try {
  const { values } = parseArgs({
    options: { staged: { type: "boolean" }, range: { type: "string" }, list: { type: "boolean" } },
  });
  if (values.staged && values.range !== undefined) throw new Error("Choose either --staged or --range.");

  const specs = affectedSpecs(changedPaths(values));
  if (!specs.length) {
    console.log("No affected desktop specs.");
  } else {
    console.log(specs.join("\n"));
    if (!values.list) {
      // Skip the automatic drag teardown so only selected specs run. One worker
      // prevents other Electron windows from interrupting a selected drag test.
      execFileSync(process.execPath, [
        process.env.npm_execpath, "test", "--", "--forbid-only", "--no-deps", "--workers=1",
        ...specs.map(spec => RegExp.escape(spec) + "$"),
      ], { stdio: "inherit" });
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
