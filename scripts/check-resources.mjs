import { execFileSync } from "node:child_process";
import console from "node:console";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

for (const name of ["app-translation", "name-abbr"]) {
  const entry = git("ls-tree", "HEAD", "--", name);
  const pin = /^160000 commit ([0-9a-f]{40})\t/.exec(entry)?.[1];
  if (!pin || git("-C", name, "rev-parse", "--show-prefix", "HEAD") !== pin ||
      git("-C", name, "status", "--porcelain", "--untracked-files=all")) {
    throw new Error(`Expected a clean ${name} checkout at ${pin ?? "a pinned commit"}. Run git submodule update --init --recursive.`);
  }
  const source = `https://github.com/tigerduck-app/${name}.git`;
  const setting = key => git("config", "-f", ".gitmodules", "--get-all", `submodule.${name}.${key}`);
  if (setting("path") !== name || setting("url") !== source ||
      git("-C", name, "remote", "get-url", "--all", "origin") !== source) {
    throw new Error(`${name} must use the official source ${source}`);
  }
  console.log(name, pin);
}

// These are the two maps consumed by the timetable renderer. Empty classroom
// translations are valid and fall back to the original room name.
function checkMap(path, valid) {
  const entries = JSON.parse(readFileSync(path, "utf8"));
  if (!entries || typeof entries !== "object" || Array.isArray(entries) || !Object.keys(entries).length) {
    throw new Error(`Expected a nonempty abbreviation map in ${path}`);
  }
  for (const [name, value] of Object.entries(entries)) {
    if (!name.trim() || !valid(value)) throw new Error(`Invalid abbreviation in ${path} for ${name}`);
  }
}

checkMap("name-abbr/class-name-abbr.json", value => typeof value === "string" && value.trim());
checkMap("name-abbr/classroom-name-abbr.json", value =>
  ["shortened_name", "pinyin", "translated"].every(key => typeof value?.[key] === "string"));
