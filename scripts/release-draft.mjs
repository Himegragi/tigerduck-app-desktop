import { execFileSync } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, openAsBlob, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { load } from "js-yaml";

const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: sha } = process.env;
const source = `https://github.com/${repository}`;
const feed = `${source}/releases/latest/download/`;
const targets = ["windows-x64", "windows-arm64", "linux-x64"];

function layout(target, version) {
  if (!targets.includes(target)) throw new Error(`Unknown package target ${target}.`);
  const [os, arch] = target.split("-");
  const windows = os === "windows";
  const channel = windows ? `latest-${arch}` : "latest";
  const manifest = windows ? `${channel}.yml` : "latest-linux.yml";
  const binary = windows ? `TigerDuck-Setup-${version}-${arch}.exe` : `TigerDuck-${version}-linux-x86_64.AppImage`;
  const names = [binary, manifest];
  if (windows) names.push(binary + ".blockmap");
  const unpacked = windows ? (arch === "x64" ? "win-unpacked" : "win-arm64-unpacked") : "linux-unpacked";
  return { os, unpacked, channel, manifest, binary, names };
}

async function checksums(path) {
  const file = lstatSync(path);
  if (!file.isFile() || !file.size) throw new Error(`Supply a nonempty regular file at ${path}.`);
  const sha256 = createHash("sha256");
  const sha512 = createHash("sha512");
  for await (const bytes of createReadStream(path)) {
    sha256.update(bytes);
    sha512.update(bytes);
  }
  return { size: file.size, digest: sha256.digest("hex"), sha512: sha512.digest("base64") };
}

async function record(target) {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (head !== sha) throw new Error(`Rebuild ${target} at the workflow SHA ${sha}.`);
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const { os, unpacked, names, channel } = layout(target, version);
  const dir = join("artifacts", os);
  const update = load(readFileSync(join(dir, unpacked, "resources", "app-update.yml"), "utf8"));
  if (update?.provider !== "generic" || update.url !== feed || update.channel !== channel) {
    throw new Error(`Fix ${target} app-update.yml to use feed ${feed} and channel ${channel}.`);
  }
  // GitHub redirects the old address after the transfer, so a link left behind would go unnoticed.
  if (readFileSync(join(dir, unpacked, "resources", "app.asar")).includes("github.com/Himegragi/")) {
    throw new Error(`Replace the personal repository address in the ${target} app. ` +
      "See docs/releases/repository-transfer.zh-TW.md.");
  }
  const files = {};
  for (const name of names) files[name] = (await checksums(join(dir, name))).digest;
  const provenance = { sha: head, target, version, run, attempt, feed: update.url, channel, files };
  writeFileSync(join(dir, "provenance.json"), JSON.stringify(provenance, null, 2));
}

function releaseText({ version, notes }) {
  const guides = ["windows", "linux"].map(os => {
    const path = `docs/releases/${os}-download.zh-TW.md`;
    const text = execFileSync("git", ["show", `${sha}:${path}`], { encoding: "utf8" });
    if (!text.includes(`${source}/releases`)) throw new Error(`Update the download link in ${path}.`);
    return text.trim().replaceAll("<版本>", version);
  });
  return [notes.trim(), ...guides,
    `[原始碼（${sha}）](${source}/tree/${sha}) · ` +
    `[建置說明](${source}/blob/${sha}/docs/build-from-source.md) · [授權](${source}/blob/${sha}/LICENSE)`,
  ].join("\n\n");
}

const api = `https://api.github.com/repos/${repository}/releases`;

async function request(url, body) {
  const response = await globalThis.fetch(url, {
    method: body ? "POST" : "GET", body, redirect: "error",
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": typeof body === "string" ? "application/json" : "application/octet-stream",
    },
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${url}. Inspect the draft before retrying.`);
  return response.json();
}

async function collect(root, version) {
  const files = [];
  for (const target of targets) {
    const dir = join(root, `candidate-${attempt}-${target}`);
    const { names, channel, binary, manifest } = layout(target, version);
    const extra = readdirSync(dir).find(name => name !== "provenance.json" && !names.includes(name));
    if (extra) throw new Error(`Unexpected file ${extra} in ${target}. Rebuild the package.`);
    const provenance = JSON.parse(readFileSync(join(dir, "provenance.json"), "utf8"));
    for (const [key, value] of Object.entries({ sha, version, target, run, attempt, feed, channel })) {
      if (provenance?.[key] !== value) throw new Error(`Rebuild ${target} with ${key} ${value}.`);
    }
    for (const name of names) {
      const path = join(dir, name);
      const { size, digest, sha512 } = await checksums(path);
      if (digest !== provenance.files?.[name]) throw new Error(`Checksum mismatch for ${name}. Rebuild ${target}.`);
      if (name === binary) {
        const metadata = load(readFileSync(join(dir, manifest), "utf8"), { filename: manifest });
        const entries = metadata?.files;
        if (!Array.isArray(entries) || entries.length !== 1 || entries[0]?.url !== binary ||
            entries[0].size !== size || entries[0].sha512 !== sha512 || metadata.version !== version ||
            metadata.path !== binary || metadata.sha512 !== sha512) {
          throw new Error(`Regenerate ${manifest} with the version, name, size and SHA-512 of ${binary}.`);
        }
      }
      files.push({ path, name, size, digest: "sha256:" + digest });
    }
  }
  return files;
}

function checkDraft(draft, tag, body) {
  if (!Number.isSafeInteger(draft.id) || draft.draft !== true || draft.prerelease !== false ||
      draft.target_commitish !== sha || draft.tag_name !== tag || draft.body !== body ||
      !draft.html_url || !Array.isArray(draft.assets)) {
    throw new Error(`Check that ${tag} is still a draft at ${sha} with the reviewed notes and installation guides.`);
  }
}

function checkAsset(asset, file) {
  if (asset?.name !== file.name || asset.state !== "uploaded" || asset.size !== file.size ||
      asset.digest !== file.digest) {
    throw new Error(`Check draft upload, size and checksum for ${file.name}. Do not publish.`);
  }
}

async function prepare(root, history) {
  const { REVIEWED_SHA, RELEASE_TAG, GH_TOKEN } = process.env;
  if (!GH_TOKEN || sha !== REVIEWED_SHA) throw new Error("Check the reviewed workflow SHA and GitHub token.");
  const verifier = fileURLToPath(new URL("./verify-release.mjs", import.meta.url));
  const candidate = JSON.parse(execFileSync(process.execPath, [verifier, REVIEWED_SHA, RELEASE_TAG, history],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }));
  const { version, tag } = candidate;
  const matches = JSON.parse(readFileSync(history, "utf8")).flat().filter(item => item.tag_name === tag);
  if (matches.length > 1 || matches.some(item => !item.draft || !Number.isSafeInteger(item.id))) {
    throw new Error(`Resolve conflicting releases for ${tag} before drafting.`);
  }
  const files = await collect(root, version);
  const body = releaseText(candidate);
  const draft = matches[0] ?? await request(api, JSON.stringify({
    tag_name: tag, target_commitish: sha, name: `TigerDuck ${tag}`, body,
    draft: true, prerelease: false, make_latest: "false",
  }));
  // Only attach assets to a newly created draft. Never edit or repair an existing release.
  if (!matches.length) {
    checkDraft(draft, tag, body);
    console.error(`Review draft ${draft.html_url} only after all uploads have been verified.`);
    const uploads = `https://uploads.github.com/repos/${repository}/releases/${draft.id}/assets`;
    if (draft.upload_url !== uploads + "{?name,label}") throw new Error("Check the draft upload URL.");
    for (const file of files) {
      const uploaded = await request(`${uploads}?name=${file.name}`, await openAsBlob(file.path));
      checkAsset(uploaded, file);
    }
  }
  const result = await request(`${api}/${draft.id}`);
  checkDraft(result, tag, body);
  for (const file of files) checkAsset(result.assets.find(asset => asset.name === file.name), file);
  if (result.assets.length !== files.length || result.id !== draft.id) {
    throw new Error(`Inspect unexpected draft assets or release ID for ${tag}. Do not publish.`);
  }
  const assets = result.assets.map(({ name, size, digest }) => ({ name, size, digest }));
  console.log(JSON.stringify({ sha, tag, run, attempt, url: result.html_url, id: draft.id, assets }));
}

try {
  if (repository !== "tigerduck-app/tigerduck-app-desktop" || !run || !attempt || !sha) {
    throw new Error("Use a release run in the transferred desktop repository.");
  }
  const [mode, input, history] = process.argv.slice(2);
  if (mode === "record") await record(input);
  else if (mode === "prepare") await prepare(input, history);
  else throw new Error("Choose record or prepare.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
