import { copyFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { generateLocalizations } from "./localizations.mjs";

const localizations = await generateLocalizations();

await Promise.all([
  build({
    entryPoints: ["src/main/index.ts", "src/preload/index.ts"],
    outbase: "src",
    outdir: "dist",
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    external: ["electron"],
  }),
  build({
    entryPoints: ["src/renderer/index.tsx"],
    outfile: "dist/renderer/index.js",
    bundle: true,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  }),
]);

await Promise.all([
  copyFile("src/renderer/index.html", "dist/renderer/index.html"),
  writeFile("dist/main/localizations.json", JSON.stringify(localizations)),
]);
