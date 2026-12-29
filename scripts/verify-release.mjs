import { execFileSync } from "node:child_process";
import console from "node:console";
import { readFileSync } from "node:fs";
import process from "node:process";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function stable(version) {
  return typeof version === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) &&
    version.split(".").every(part => Number.isSafeInteger(Number(part)));
}

function checkUpgrade(version, history) {
  const invalid = new Error("Refresh release history with gh api --paginate --slurp and check stable tag names.");
  let pages;
  try {
    pages = JSON.parse(readFileSync(history, "utf8"));
  } catch {
    throw invalid;
  }
  if (!Array.isArray(pages) || !pages.length || !pages.every(Array.isArray)) throw invalid;
  let previous;
  for (const release of pages.flat()) {
    if (typeof release?.draft !== "boolean" || typeof release.prerelease !== "boolean" ||
        typeof release.tag_name !== "string") throw invalid;
    if (release.draft || release.prerelease) continue;
    const tag = release.tag_name;
    if (!tag.startsWith("v") || !stable(tag.slice(1))) throw invalid;
    if (!previous || higher(tag.slice(1), previous.slice(1))) previous = tag;
  }
  if (!previous && version !== "1.0.0") throw new Error("The first stable release must be v1.0.0.");
  if (previous && !higher(version, previous.slice(1))) {
    throw new Error(`Set package.json to a version higher than ${previous}.`);
  }
}

function higher(candidate, previous) {
  const next = candidate.split(".").map(Number);
  const last = previous.split(".").map(Number);
  const difference = next.findIndex((part, index) => part !== last[index]);
  return difference !== -1 && next[difference] > last[difference];
}

function verify([sha, tag, history, ...extra]) {
  if (!sha || !tag || !history || extra.length) {
    throw new Error("Usage: npm run verify:release -- <reviewed-sha> <tag> <releases.json>");
  }
  const status = git("status", "--porcelain=v2", "--branch", "--untracked-files=no").split(/\r?\n/);
  if (!/^[a-f0-9]{40}$/.test(sha) || !status.includes(`# branch.oid ${sha}`)) {
    throw new Error("Check out the reviewed commit and pass its full SHA matching HEAD.");
  }
  if (status.some(line => line && !line.startsWith("# "))) {
    throw new Error("Use a clean checkout of the reviewed commit without staged or unstaged changes.");
  }
  const { version } = JSON.parse(git("show", `${sha}:package.json`));
  if (!stable(version)) throw new Error("Set package.json version to a stable major.minor.patch number.");
  if (tag !== `v${version}`) throw new Error(`For package.json version ${version}, use tag v${version}.`);
  checkUpgrade(version, history);
  if (git("tag", "--list", tag).trim() && git("rev-parse", `refs/tags/${tag}^{commit}`).trim() !== sha) {
    throw new Error(`Tag ${tag} points to a different commit. Check the reviewed SHA and release version.`);
  }
  const file = `docs/releases/${tag}.md`;
  let notes;
  try {
    notes = git("cat-file", "blob", `${sha}:${file}`);
  } catch {
    throw new Error(`Commit release notes in ${file} for ${tag}.`);
  }
  if (!notes.trim()) throw new Error(`Commit nonempty release notes in ${file} for ${tag}.`);
  return { sha, version, tag, notes };
}

try {
  console.log(JSON.stringify(verify(process.argv.slice(2))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
