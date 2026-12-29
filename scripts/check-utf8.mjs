import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { TextDecoder } from "node:util";

const acceptanceScreenshot = /^docs\/acceptance\/\d+\/\d+\/(?:before|after)\/[^/]+\.png$/;
const packagingPng = /^packaging\/(?:icon-source\.png|icons\/\d+x\d+\.png)$/;
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const icoSignature = Buffer.from([0x00, 0x00, 0x01, 0x00]);

const index = execFileSync("git", ["ls-files", "--stage", "-z"], { encoding: "utf8" });
const files = [];
for (const entry of index.split("\0")) {
  const match = /^(100644|100755) ([0-9a-f]+) 0\t(.*)$/s.exec(entry);
  // Symlinks and submodules have distinct modes.
  if (match) files.push({ oid: match[2], path: match[3] });
}

const batch = execFileSync("git", ["cat-file", "--batch"], {
  input: files.map(({ oid }) => oid + "\n").join(""),
  maxBuffer: Infinity,
});
const decoder = new TextDecoder("utf-8", { fatal: true });
let offset = 0;
for (const { oid, path } of files) {
  const newline = batch.indexOf(10, offset);
  const [id, type, size] = batch.toString("ascii", offset, newline).split(" ");
  if (id !== oid || type !== "blob") throw new Error(`Missing index blob for ${path}`);
  const end = newline + 1 + Number(size);
  const bytes = batch.subarray(newline + 1, end);
  offset = end + 1;

  if ((acceptanceScreenshot.test(path) || packagingPng.test(path)) &&
      bytes.subarray(0, pngSignature.length).equals(pngSignature)) continue;
  if (path === "packaging/icon.ico" && bytes.subarray(0, icoSignature.length).equals(icoSignature)) continue;

  const prefix = bytes.length >= 2 && bytes.readUInt16BE(0);
  if (prefix === 0xfffe || prefix === 0xfeff) {
    console.error(`${path}: UTF-16 BOM`);
  } else if (bytes.includes(0)) {
    console.error(`${path}: contains a NUL byte`);
  } else {
    let text;
    try {
      text = decoder.decode(bytes);
    } catch {
      console.error(`${path}: invalid UTF-8`);
      process.exitCode = 1;
      continue;
    }
    if (text.includes("\uFFFD")) {
      console.error(`${path}: contains U+FFFD`);
    } else if (path === "scripts/pending-desktop-translations.json") {
      // Code-page loss still produces valid UTF-8. Check message values only.
      for (const [locale, messages] of Object.entries(JSON.parse(text))) {
        for (const [key, value] of Object.entries(messages)) {
          if (/\?{2,}/.test(value)) {
            console.error(`${path}: ${locale}.${key} contains repeated question marks (possible encoding loss)`);
            process.exitCode = 1;
          }
        }
      }
      continue;
    } else {
      continue;
    }
  }
  process.exitCode = 1;
}
