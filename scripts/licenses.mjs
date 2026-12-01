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

import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { URL } from "node:url";

// Shipped packages that publish no licence file, and what the list says instead.
const withoutLicenseFile = {
  "lazy-val": "Declares the MIT licence in its package.json but publishes no licence file.",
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
  note: "TigerDuck's interface text, shipped as localizations.json. Published separately from the app, "
    + "so there is no released version to name.",
};
const swiftLicense = "Apache-2.0 WITH Swift-exception";
const scoreParserPackages = [
  {
    identity: "swift-soup", dir: "native/score-grades", name: "SwiftSoup 2.14.4",
    license: "MIT", url: "https://github.com/scinfu/SwiftSoup",
    note: "Parses the school transcript in the WebAssembly score parser.",
  },
  {
    identity: "swift", dir: "native/score-grades/licenses/swift", name: "Swift 6.4.3",
    license: swiftLicense, url: "https://github.com/swiftlang/swift",
  },
  {
    identity: "swift-foundation", dir: "native/score-grades/licenses/foundation", name: "Swift Foundation",
    license: swiftLicense, url: "https://github.com/swiftlang/swift-foundation",
  },
  {
    identity: "swift-collections", dir: "native/score-grades/licenses/swift-collections", name: "Swift Collections",
    license: swiftLicense, url: "https://github.com/apple/swift-collections",
    note: "Linked into the WebAssembly score parser as Foundation Collections.",
  },
  {
    identity: "icu", dir: "native/score-grades/licenses/icu", name: "ICU 76.1",
    license: "Unicode-3.0", url: "https://icu.unicode.org/",
  },
  {
    identity: "llvm-runtime", dir: "native/score-grades/licenses/llvm", name: "LLVM runtime libraries",
    license: "Apache-2.0 WITH LLVM-exception", url: "https://github.com/llvm/llvm-project",
    note: "The module links libc++, libc++abi and compiler-rt. Their legacy licence terms are included.",
  },
  {
    identity: "wasi-libc", dir: "native/score-grades/licenses/wasi-libc", name: "WASI libc",
    license: "(Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT) AND BSD-2-Clause AND BSD-3-Clause AND CC0-1.0 AND SunPro",
    url: "https://github.com/WebAssembly/wasi-libc",
  },
];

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
  const missingNote = withoutLicenseFile[manifest?.name];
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
    packageEntry(runtime),
    ...scoreParserPackages.map(packageEntry),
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

/**
 * Fails when an esbuild bundle took code from a package the licence list does not name, so the
 * list cannot fall behind what the app really ships.
 */
export function checkBundledPackages(catalog, metafiles) {
  const listed = new Set(catalog.packages.map(({ identity }) => identity));
  const root = resolve(".");
  for (const metafile of metafiles) {
    for (const input of Object.keys(metafile.inputs)) {
      const path = relative(root, resolve(input)).split(sep).join("/");
      const match = /^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path);
      if (!match && !path.startsWith("..")) continue;
      const identity = match?.[0].replace(/^node_modules\//, "");
      if (!identity || !listed.has(identity)) {
        throw new Error(`The app bundles ${input}, which is not in the licence list`);
      }
    }
  }
}
