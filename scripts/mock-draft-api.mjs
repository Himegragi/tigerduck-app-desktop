// Node --import fixture. No requests leave the subprocess.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";

const path = "/repos/tigerduck-app/tigerduck-app-desktop/releases";
const api = "https://api.github.com" + path;
const uploads = "https://uploads.github.com" + path + "/71/assets";
globalThis.fetch = async (url, { method = "GET", body }) => {
  appendFileSync("requests", `${method} ${url}\n`);
  if (method === "POST" && url === api) {
    const draft = {
      ...JSON.parse(body), id: 71, html_url: "https://example.invalid/draft/71",
      upload_url: uploads + "{?name,label}", assets: [],
    };
    writeFileSync("draft.json", JSON.stringify(draft));
    return globalThis.Response.json(draft, { status: 201 });
  }
  const draft = JSON.parse(readFileSync("draft.json"));
  if (method === "POST" && url.startsWith(uploads + "?name=")) {
    const name = new URL(url).searchParams.get("name");
    const size = body.size;
    const digest = "sha256:" + createHash("sha256").update(await body.bytes()).digest("hex");
    const asset = { name, size, digest, state: "uploaded" };
    draft.assets.push(asset);
    writeFileSync("draft.json", JSON.stringify(draft));
    return globalThis.Response.json(asset, { status: 201 });
  }
  if (method === "GET" && url === api + "/71") {
    if (process.env.INCOMPLETE) draft.assets.pop();
    if (process.env.WRONG_DIGEST) draft.assets[0].digest = "sha256:incorrect";
    if (process.env.PUBLISHED) draft.draft = false;
    return globalThis.Response.json(draft);
  }
  throw new Error(`Unexpected ${method} ${url}`);
};
