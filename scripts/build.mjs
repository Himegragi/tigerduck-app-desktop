import { copyFile } from "node:fs/promises";
import { build } from "esbuild";

await Promise.all([
  build({
    entryPoints: ["src/main/index.ts", "src/preload/index.ts"],
    outbase: "src",
    outdir: "dist",
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    external: ["electron", "electron-updater"],
  }),
  build({
    entryPoints: ["src/renderer/index.tsx"],
    outfile: "dist/renderer/index.js",
    bundle: true,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  }),
]);

await copyFile("src/renderer/index.html", "dist/renderer/index.html");
