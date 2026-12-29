import { copyFile, readFile, writeFile } from "node:fs/promises";
import { argv } from "node:process";
import { build } from "esbuild";
import { checkBundledPackages, generateLicenses, recordSharedResourceSources } from "./licenses.mjs";
import { generateLocalizations } from "./localizations.mjs";

const localizations = await generateLocalizations();
const licenses = await generateLicenses();

const testBuild = argv.includes("--test");
const outdir = testBuild ? "dist-test" : "dist";

const bundles = await Promise.all([
  build({
    entryPoints: ["src/main/index.ts", "src/preload/index.ts"],
    outbase: "src",
    outdir,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    preserveSymlinks: true,
    platform: "node",
    target: "node24",
    external: ["electron", "electron-updater"],
    define: { TIGERDUCK_TEST_BUILD: String(testBuild) },
    minifySyntax: true,
    metafile: true,
  }),
  build({
    entryPoints: ["src/renderer/index.tsx"],
    outfile: `${outdir}/renderer/index.js`,
    bundle: true,
    preserveSymlinks: true,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    metafile: true,
  }),
]);
checkBundledPackages(licenses, bundles.map(({ metafile }) => metafile));
recordSharedResourceSources(licenses);

await Promise.all([
  copyFile("src/renderer/index.html", `${outdir}/renderer/index.html`),
  writeFile(`${outdir}/main/localizations.json`, JSON.stringify(localizations)),
  writeFile(`${outdir}/main/licenses.json`, JSON.stringify(licenses)),
]);

if (testBuild) {
  const { name, productName, version } = JSON.parse(await readFile("package.json", "utf8"));
  await writeFile(`${outdir}/package.json`, JSON.stringify({
    name, productName, version, main: "main/index.cjs",
  }));
}
