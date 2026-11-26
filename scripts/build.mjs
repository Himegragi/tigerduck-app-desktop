import { copyFile, readFile, writeFile } from "node:fs/promises";
import { argv } from "node:process";
import { build } from "esbuild";

const testBuild = argv.includes("--test");
const outdir = testBuild ? "dist-test" : "dist";

await Promise.all([
  build({
    entryPoints: ["src/main/index.ts", "src/preload/index.ts"],
    outbase: "src",
    outdir,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    external: ["electron", "electron-updater"],
    define: { TIGERDUCK_TEST_BUILD: String(testBuild) },
    minifySyntax: true,
  }),
  build({
    entryPoints: ["src/renderer/index.tsx"],
    outfile: `${outdir}/renderer/index.js`,
    bundle: true,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  }),
]);

await copyFile("src/renderer/index.html", `${outdir}/renderer/index.html`);
if (testBuild) {
  const { name, productName, version } = JSON.parse(await readFile("package.json", "utf8"));
  await writeFile(`${outdir}/package.json`, JSON.stringify({
    name, productName, version, main: "main/index.cjs",
  }));
}
