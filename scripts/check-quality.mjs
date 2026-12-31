import { execSync } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { checked } from "./quality-result.mjs";

const [profile, ...extra] = process.argv.slice(2);
if (!["draft", "full"].includes(profile) || extra.length) {
  throw new Error("Usage: node scripts/check-quality.mjs draft|full");
}
const checks = [
  ["Resources", "check:resources"],
  ["Typecheck", "typecheck"],
  ["Lint", "lint"],
  ["Build", "build"],
];
if (profile === "full") {
  checks.push(["Architecture", "check:architecture"], ["Verifier tests", "test:verifier"]);
}

const summary = process.env.GITHUB_STEP_SUMMARY;
for (const [label, task] of checks) {
  try {
    // Only the production build should publish its subchecks. Test fixtures
    // deliberately build invalid packages and must not write to the PR summary.
    const env = task === "build" ? { ...process.env, TIGERDUCK_BUILD_SUMMARY: summary } : process.env;
    await checked(label, () => execSync("npm run " + task, { stdio: "inherit", env }), summary);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
