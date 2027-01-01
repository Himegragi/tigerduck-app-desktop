import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const env = { ...process.env };
// Desktop tooling can launch terminals with Electron's Node-only mode enabled.
delete env.ELECTRON_RUN_AS_NODE;

const { status, error } = spawnSync(
  process.execPath,
  [require.resolve("electron/cli.js"), ".", ...process.argv.slice(2)],
  { env, stdio: "inherit" },
);

if (error) throw error;
process.exitCode = status ?? 1;
