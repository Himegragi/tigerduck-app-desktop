// Builds the licence list behind Settings → About → Open-source licenses: every package the
// desktop app ships, with its licence files verbatim, like the Mac app's tools/generate_licenses.py.
//
// "Ships" means what electron-builder packs and esbuild bundles: every package in
// package-lock.json that is not a development dependency (electron-builder copies them all into
// the app), plus the Electron runtime the app runs in and the interface text from
// app-translation. checkBundledPackages then proves the bundles use nothing else.
//
// Anything the list cannot account for stops the build: a shipped package that is not installed,
// is installed at another version than the lockfile pins, declares no licence, or ships no licence
// file without a reason recorded below.

import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { URL } from "node:url";

// Shipped packages that publish no licence file, and what the list says instead.
const withoutLicenseFile = {
  "lazy-val@1.0.5": "The published package names Vladimir Krivosheev as author and declares the MIT licence in package.json. It includes no licence file.",
};

// Ships with the app without being one of its npm dependencies.
const runtime = {
  identity: "electron",
  dir: "node_modules/electron",
  name: "Electron",
  note: "The runtime TigerDuck runs in. The notices of the Chromium and Node.js code inside it ship "
    + "next to the app in LICENSES.chromium.html.",
};
const translations = {
  identity: "app-translation",
  dir: "app-translation",
  name: "app-translation",
  license: "AGPL-3.0",
  url: "https://github.com/tigerduck-app/app-translation",
  note: "TigerDuck's interface text, shipped as localizations.json.",
};

const licenseFile = /^(licen[cs]e|copying)(\.(md|txt))?$/i;
const noticeFile = /^(notice|third_party_notices)(\.(md|txt))?$/i;
// A copyright line as its holder wrote it, not a licence's prose about "the above copyright notice".
const copyrightLine = /^\s*(copyright\s*(\(c\)|©|\d)|\(c\)\s*\d|©)/i;
// The GNU licences open with the copyright of the licence document itself, which is not the package's.
const licenseDocumentCopyright = /Free Software Foundation/;

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

/** Whether `path` really lives in `dir`, links followed, so a package cannot publish a file from elsewhere. */
async function within(path, dir) {
  const [file, root] = await Promise.all([realpath(path), realpath(dir)]);
  return file.startsWith(root + sep);
}

async function licenseTexts(dir, owner) {
  const entries = await readdir(dir, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isFile() || entry.isSymbolicLink()).map(({ name }) => name).sort();
  const files = [...names.filter((name) => licenseFile.test(name)), ...names.filter((name) => noticeFile.test(name))];
  const texts = [];
  for (const file of files) {
    const path = join(dir, file);
    if (!(await within(path, dir))) {
      throw new Error(`${owner}'s ${file} resolves outside ${dir}; refusing to copy it into the licence list`);
    }
    texts.push({ file, text: `${(await readFile(path, "utf8")).trim()}\n` });
  }
  return { texts, licenses: texts.filter(({ file }) => licenseFile.test(file)) };
}

/** An https address for the package's website or repository, or undefined. */
function website({ homepage, repository }) {
  const candidates = [homepage, typeof repository === "string" ? repository : repository?.url];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    let url = candidate.trim()
      .replace(/^git\+/, "")
      .replace(/^ssh:\/\/git@/, "https://")
      .replace(/^git@([^:/]+):/, "https://$1/")
      .replace(/^git:\/\//, "https://")
      .replace(/^github:/, "")
      .replace(/\.git$/, "")
      .replace(/#readme$/, "");
    if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`;
    if (URL.canParse(url) && new URL(url).protocol === "https:") return url;
  }
  return undefined;
}

function declaredLicense({ license, licenses }) {
  if (typeof license === "string") return license;
  if (typeof license?.type === "string") return license.type;
  if (Array.isArray(licenses) && licenses.length > 0) return licenses.map((entry) => entry.type ?? entry).join(" OR ");
  return undefined;
}

async function packageEntry({ identity, dir, expectedVersion, name, note, firstParty, license, url }) {
  const manifest = await readJson(join(dir, "package.json")).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  const label = `${manifest?.name ?? name ?? identity}${expectedVersion ? ` ${expectedVersion}` : ""}`;
  if (expectedVersion && !manifest) {
    throw new Error(`${label} ships with the app but is not installed in ${dir}. Run npm ci.`);
  }
  if (expectedVersion && manifest.version !== expectedVersion) {
    throw new Error(`${dir} holds ${manifest.name} ${manifest.version}, but package-lock.json pins ${expectedVersion}. Run npm ci.`);
  }
  const declared = license ?? declaredLicense(manifest ?? {});
  if (!declared) throw new Error(`${label} ships with the app but declares no licence`);

  const { texts, licenses } = await licenseTexts(dir, label);
  const missingNote = withoutLicenseFile[`${manifest?.name}@${manifest?.version}`];
  if (licenses.length === 0 && !missingNote) {
    throw new Error(`${label} ships with the app but has no LICENSE or COPYING file in ${dir}`);
  }
  const copyright = (licenses[0]?.text ?? "").split("\n")
    .filter((line) => copyrightLine.test(line) && !licenseDocumentCopyright.test(line))
    .map((line) => line.trim());
  return {
    identity,
    name: name ?? manifest.name,
    version: manifest?.version,
    url: url ?? (manifest && website(manifest)),
    license: declared,
    copyright: [...new Set(copyright)],
    note: note ?? (licenses.length === 0 ? missingNote : undefined),
    firstParty: firstParty || undefined,
    texts,
  };
}

/** The licence list for the packages the app ships, read from package-lock.json and node_modules. */
export async function generateLicenses() {
  const lock = await readJson("package-lock.json");
  const electronVersion = lock.packages?.["node_modules/electron"]?.version;
  if (!electronVersion) throw new Error("package-lock.json does not pin the Electron runtime");
  const shipped = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path.startsWith("node_modules/") || entry.dev || entry.link) continue;
    // An optional package npm left out on this platform does not ship.
    if ((entry.optional || entry.devOptional) && !(await lstat(path).catch(() => undefined))) continue;
    shipped.push({ identity: path.replace(/^node_modules\//, ""), dir: path, expectedVersion: entry.version });
  }
  if (shipped.length === 0) throw new Error("package-lock.json lists no packages that ship with the app");

  const packages = await Promise.all([
    ...shipped.map(packageEntry),
    packageEntry({ ...runtime, expectedVersion: electronVersion }),
    packageEntry({
      identity: "name-abbr", dir: "name-abbr", name: "name-abbr", license: "MIT",
      url: "https://github.com/tigerduck-app/name-abbr", firstParty: true,
    }),
    packageEntry({ ...translations, firstParty: true }),
  ]);
  packages.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })
    || (a.version ?? "").localeCompare(b.version ?? "", "en", { numeric: true }));
  return { packages };
}

/** Record the checkout revisions that supplied the shared data in the build. */
export function recordSharedResourceSources(catalog) {
  for (const item of catalog.packages.filter(({ firstParty }) => firstParty)) {
    const revision = execFileSync("git", ["-C", item.identity, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const pinned = execFileSync("git", ["rev-parse", `HEAD:${item.identity}`], { encoding: "utf8" }).trim();
    if (revision !== pinned) {
      throw new Error(`${item.identity} is at ${revision}, but the desktop commit pins ${pinned}. Run git submodule update --init --recursive.`);
    }
    item.revision = revision;
    item.url = `${item.url}/tree/${revision}`;
  }
}

/**
 * Fails when an esbuild bundle took code from a package the licence list does not name, so the
 * list cannot fall behind what the app really ships.
 */
export function checkBundledPackages(catalog, metafiles) {
  const listed = new Set(catalog.packages.map(({ identity }) => identity));
  const root = resolve(".");
  // esbuild follows a node_modules junction. Across Windows drives, relative()
  // returns an absolute path, so checking for ".." alone misses unlisted inputs.
  const modules = realpathSync("node_modules");
  for (const metafile of metafiles) {
    for (const input of Object.keys(metafile.inputs)) {
      const dependency = relative(modules, resolve(input));
      const local = isAbsolute(dependency) || dependency.startsWith("..");
      const path = (local ? relative(root, resolve(input)) : join("node_modules", dependency)).split(sep).join("/");
      const match = /^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path);
      if (!match && !path.startsWith("..") && !isAbsolute(path)) continue;
      const identity = match?.[0].replace(/^node_modules\//, "");
      if (!identity || !listed.has(identity)) {
        throw new Error(`The app bundles ${input}, which is not in the licence list`);
      }
    }
  }
}
