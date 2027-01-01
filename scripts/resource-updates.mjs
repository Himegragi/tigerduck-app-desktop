import { execFileSync } from "node:child_process";
import console from "node:console";
import { appendFile, readFile } from "node:fs/promises";
import process from "node:process";
import { generateLocalizations } from "./localizations.mjs";

const resources = {
  "app-translation": "Desktop languages and UI copy. Checks required catalog keys and upstream coverage of temporary translations.",
  "name-abbr": "Timetable course names, classrooms, and original text when a lookup misses. Checks both table formats and runs the timetable scenarios in desktop CI.",
};

function pin(revision, resource) {
  const entry = execFileSync("git", ["ls-tree", revision, "--", resource], { encoding: "utf8" });
  const match = /^160000 commit ([0-9a-f]{40})\t/.exec(entry);
  return match?.[1];
}

async function checkAbbreviations(path, validEntry) {
  const table = JSON.parse(await readFile(`name-abbr/${path}.json`, "utf8"));
  if (!table || Array.isArray(table) || typeof table !== "object" || !Object.keys(table).length) {
    throw new Error(`Invalid abbreviation table: ${path}`);
  }
  for (const [name, entry] of Object.entries(table)) {
    if (!name.trim() || !validEntry(entry)) throw new Error(`Invalid abbreviation in ${path}: ${name}`);
  }
}

const base = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(base ?? "")) throw new Error("Pass the full pull request base SHA");
const mergeBase = execFileSync("git", ["merge-base", base, "HEAD"], { encoding: "utf8" }).trim();

const rows = [];
const changed = [];
for (const [resource, impact] of Object.entries(resources)) {
  const before = pin(mergeBase, resource);
  const after = pin("HEAD", resource);
  if (!after) throw new Error(`Missing gitlink for ${resource}`);
  if (before === after) continue;
  changed.push(resource);
  rows.push(`| ${resource} | ${before ? `\`${before}\`` : "Not present"} | \`${after}\` | ${impact} |`);
}

const summary = changed.length
  ? ["## Shared resource updates", "| Resource | Base pin | Candidate pin | Impact and checks |",
    "| --- | --- | --- | --- |", ...rows, ""].join("\n")
  : "No shared resource pins changed.\n";
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);

if (changed.includes("app-translation")) {
  await generateLocalizations({ checkPendingRetirement: true });
}
if (changed.includes("name-abbr")) {
  await checkAbbreviations("class-name-abbr", (entry) => typeof entry === "string" && Boolean(entry.trim()));
  await checkAbbreviations("classroom-name-abbr", (entry) => entry
    && ["shortened_name", "pinyin", "translated"].every((field) => typeof entry[field] === "string"));
}
