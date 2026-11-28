import { execFileSync } from "node:child_process";
import console from "node:console";
import { readFileSync } from "node:fs";
import process from "node:process";
import { TextDecoder } from "node:util";

const paths = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
const decoder = new TextDecoder("utf-8", { fatal: true });
for (const path of paths) {
  if (!path || path === "app-translation") continue;
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    if (error.code === "ENOENT") continue; // A tracked file may have been deleted locally.
    throw error;
  }
  if (bytes.subarray(0, 8192).includes(0)) continue;
  try {
    if (!decoder.decode(bytes).includes("\uFFFD")) continue;
    console.error(`${path}: contains U+FFFD`);
  } catch {
    console.error(`${path}: invalid UTF-8`);
  }
  process.exitCode = 1;
}
