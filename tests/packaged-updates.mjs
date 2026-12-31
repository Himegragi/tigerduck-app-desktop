import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import console from "node:console";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { Transform } from "node:stream";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import { URL } from "node:url";
import { _electron, expect } from "@playwright/test";
import builder from "electron-builder";
import { expectAboutVersion } from "./fixtures/about-version.mts";

const windows = process.platform === "win32" && ["x64", "arm64"].includes(process.arch);
const appImage = process.platform === "linux" && process.arch === "x64";
assert(windows || appImage, "Run on a supported native desktop architecture.");

const exec = promisify(execFile);
const scratch = await mkdtemp(join(tmpdir(), "tigerduck-updates-"));
const productName = `TigerDuck-Update-Test-${basename(scratch).split("-").at(-1)}`;
const packageName = productName.toLowerCase();
const installDir = join(scratch, "installed");
const oldVersion = "1.0.0";
const newVersion = "1.0.1";
const artifact = (version) => windows
  ? `${productName}-Setup-${version}-${process.arch}.exe`
  : `${productName}-${version}-linux-x86_64.AppImage`;
const manifest = windows ? `latest-${process.arch}.yml` : "latest-linux.yml";
const currentBuild = join(scratch, "current");
const nextBuild = join(scratch, "next");
const executable = join(installDir, windows ? `${productName}.exe` : artifact(oldVersion));
const uninstaller = join(installDir, `Uninstall ${productName}.exe`);
const appResources = join(installDir, "resources", "app.asar");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// Use NSIS's real installer cache with a unique package name for this run.
const nsisCache = windows ? join(env.LOCALAPPDATA, `${packageName}-updater`) : null;
if (appImage) {
  // Use Xvfb's X11 display even when WSLg exports a Wayland socket.
  if (env.DISPLAY) delete env.WAYLAND_DISPLAY;
  env.APPIMAGE_EXTRACT_AND_RUN ??= "1";
  env.XDG_CACHE_HOME = join(scratch, "cache");
}

let serveUpdate = false;
let damageArtifact = false;
let omitOldBlockmap = false;
let rejectRanges = false;
const servedBlockmaps = new Set();
let missingOldBlockmap = false;
let servedRange = false;
let rejectedRange = false;
let requestedFullArtifact = false;
const { promise: failedCheck, resolve: finishCheck } = Promise.withResolvers();
const server = createServer((request, response) => {
  void (async () => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === `/${manifest}`) {
      if (!serveUpdate) {
        response.writeHead(503).end("Feed temporarily unavailable");
        finishCheck();
        return;
      }
    }

    const isUpdateArtifact = path === `/${artifact(newVersion)}`;
    const isOldBlockmap = windows && path === `/${artifact(oldVersion)}.blockmap`;
    const isNewBlockmap = windows && path === `/${artifact(newVersion)}.blockmap`;
    if (isOldBlockmap && omitOldBlockmap) {
      missingOldBlockmap = true;
      response.writeHead(404).end();
      return;
    }
    if (path !== `/${manifest}` && !isUpdateArtifact && !isOldBlockmap && !isNewBlockmap) {
      response.writeHead(404).end();
      return;
    }

    const file = join(isOldBlockmap ? currentBuild : nextBuild, basename(path));
    const { size } = await stat(file);
    if (isUpdateArtifact && request.headers.range) {
      if (rejectRanges) {
        rejectedRange = true;
        response.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        return;
      }
      // Both packaging configs use single byte ranges for differential updates.
      const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range);
      const start = Number(match?.[1]);
      const end = Number(match?.[2]);
      if (!match || start > end || end >= size) {
        response.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        return;
      }
      response.writeHead(206, {
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${size}`,
      });
      servedRange = true;
      send(createReadStream(file, { start, end }), end - start + 1);
      return;
    }

    response.writeHead(200, { "Content-Length": size });
    if (isOldBlockmap || isNewBlockmap) servedBlockmaps.add(path);
    if (isUpdateArtifact) requestedFullArtifact = true;
    send(createReadStream(file), size);

    function send(body, length) {
      body.on("error", () => response.destroy());
      // Byte 80 of the whole Windows installer is in its DOS stub: an updater that skipped the SHA-512
      // check could still run that file, so only the check can turn it away. Each byte range is damaged too.
      const damaged = damageArtifact && isUpdateArtifact;
      (damaged ? body.pipe(flipByte(Math.min(80, length - 1))) : body).pipe(response);
    }
  })().catch((error) => response.destroy(error));
});

// Changes one byte and keeps the length.
function flipByte(position) {
  let offset = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      const index = position - offset;
      offset += chunk.length;
      if (index >= 0 && index < chunk.length) chunk[index] ^= 0xff;
      done(null, chunk);
    },
  });
}

async function packageVersion(version, output) {
  const { Arch, Platform, build } = builder;
  const arch = Arch[process.arch];
  await build({
    targets: windows ? Platform.WINDOWS.createTarget("nsis", arch)
      : Platform.LINUX.createTarget("AppImage", arch),
    publish: "never",
    config: {
      extends: resolve(windows ? "packaging/windows.yml" : "packaging/linux.yml"),
      appId: `com.tigerduck.desktop.updatetest.${basename(scratch)}`,
      productName,
      directories: { output },
      extraMetadata: { name: packageName, version },
      publish: { url: `http://127.0.0.1:${server.address().port}/` },
    },
  });
  await access(join(output, manifest));
}

async function waitForVersion(path, version, beforeClose = async () => {}) {
  const desktop = await _electron.launch({
    executablePath: path,
    args: [`--user-data-dir=${join(scratch, "profile")}`],
    chromiumSandbox: true,
    env,
  });
  const child = desktop.process();
  let logs = "";
  let closing;
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => { logs += chunk.toString(); });
  }
  try {
    const page = await desktop.firstWindow();
    await beforeClose(() => logs);
    await page.waitForLoadState();
    await desktop.evaluate(() => {
      const fetchNetwork = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        const url = new URL(input instanceof globalThis.Request ? input.url : input);
        if (url.hostname === "127.0.0.1") return fetchNetwork(input, init);
        return Promise.resolve(new globalThis.Response(null, { status: 503 }));
      };
    });
    const messages = await page.evaluate(async () => (await globalThis.tigerDuck.getLocalization()).messages);
    // Only the sign-in screen offers this button, however that screen is presented.
    await page.getByRole("button", { name: messages.onboarding_skip_for_now, exact: true }).click();
    const opened = desktop.waitForEvent("window");
    await page.getByRole("button", { name: messages.feature_settings, exact: true }).click();
    const settings = await opened;
    await settings.getByRole("tab", { name: messages.settings_section_about, exact: true }).click();
    await expectAboutVersion(settings, messages.desktop_about_version_value, version);
    // Quitting with a pending update starts the installer first; slow ARM64 runners exceed 30 s.
    const closed = desktop.waitForEvent("close", { timeout: 120_000 });
    closing = { at: Date.now(), cpus: cpus() };
    await page.close();
    await closed;
    assert.equal(child.exitCode, 0);
  } catch (error) {
    process.stderr.write(logs);
    // A busy machine slows Electron's exit: the installer of a pending update then ends the old
    // app (exit code 4294967295), or the close event does not arrive in time.
    if (closing) {
      process.stderr.write(`\n${Date.now() - closing.at} ms after closing the window: exit code ${child.exitCode}, ` +
        `processors ${busyShare(closing.cpus)}% busy.\n${await processList()}\n`);
    }
    throw error;
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await desktop.close();
    }
  }
}

// Share of all processor time since `before` that was not idle.
function busyShare(before) {
  let idle = 0;
  let total = 0;
  cpus().forEach(({ times }, index) => {
    for (const [mode, time] of Object.entries(times)) {
      total += time - before[index].times[mode];
      if (mode === "idle") idle += time - before[index].times[mode];
    }
  });
  return Math.round(100 * (1 - idle / total));
}

// The test app's processes, the installer included.
async function processList() {
  try {
    const { stdout } = windows
      ? await exec("powershell.exe", [
        "-NoProfile", "-Command", "Get-CimInstance Win32_Process | " +
          "Where-Object { $_.CommandLine -like \"*$env:TEST_TIGERDUCK_NAME*\" } | " +
          "ForEach-Object { '{0} parent={1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CommandLine }",
      ], { env: { ...env, TEST_TIGERDUCK_NAME: productName }, timeout: 60_000 })
      : await exec("ps", ["-eo", "pid,ppid,stat,time,args"], { timeout: 60_000 });
    const lines = stdout.split("\n").filter((line) => line.toLowerCase().includes(packageName));
    return `Test app processes still running:\n${lines.join("\n") || "none"}`;
  } catch (error) {
    return `Could not list processes: ${error.message}`;
  }
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  await packageVersion(oldVersion, currentBuild);
  await packageVersion(newVersion, nextBuild);

  if (windows) {
    await installOldVersion();
  } else {
    await mkdir(installDir);
    await copyFile(join(currentBuild, artifact(oldVersion)), executable);
  }

  await waitForVersion(executable, oldVersion, async () => {
    await Promise.race([
      failedCheck,
      setTimeout(15_000, undefined, { ref: false }).then(() => assert.fail("No startup update check")),
    ]);
  });
  process.stdout.write("TigerDuck remained usable with the update feed unavailable.\n");

  serveUpdate = true;
  await verifyDamagedDownload();
  // The next check, on the same installation, gets the undamaged file.
  await verifyUpdate("differential");
  const started = Date.now();
  if (windows) {
    await uninstallWindows();
    await rm(installDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    await rm(nsisCache, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    await installOldVersion();
    omitOldBlockmap = true;
  } else {
    await rm(env.XDG_CACHE_HOME, { recursive: true, force: true });
    await copyFile(join(currentBuild, artifact(oldVersion)), executable);
    rejectRanges = true;
  }
  await verifyUpdate("full");
  process.stdout.write(`Full-download case took ${((Date.now() - started) / 1000).toFixed(1)} s with the same packages.\n`);
} finally {
  server.close();
  server.closeAllConnections();
  if (windows) {
    try {
      const installed = await access(uninstaller).then(() => true, () => false);
      if (installed) await uninstallWindows();
    } catch (error) {
      console.error("Could not uninstall update test app", error);
      process.exitCode = 1;
    }
    try {
      await rm(nsisCache, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    } catch (error) {
      console.error("Could not remove update test installer cache", error);
      process.exitCode = 1;
    }
  }
  try {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  } catch (error) {
    console.error("Could not remove update test scratch directory", error);
    process.exitCode = 1;
  }
}

async function uninstallWindows() {
  // NSIS runs in place with _?= as the last, unquoted argument.
  await exec(uninstaller, ["/S", `_?=${installDir}`], {
    windowsVerbatimArguments: true,
    timeout: 60_000,
  });
  await assert.rejects(access(appResources), { code: "ENOENT" }, "The uninstaller returned before removing the app");
}

async function installOldVersion() {
  // NSIS expects the unquoted /D switch last, including for paths with spaces.
  await exec(join(currentBuild, artifact(oldVersion)), ["/S", `/D=${installDir}`], {
    windowsVerbatimArguments: true,
    timeout: 60_000,
  });
  await access(join(nsisCache, "installer.exe"));
}

async function verifyDamagedDownload() {
  damageArtifact = true;
  servedRange = false;
  requestedFullArtifact = false;
  await waitForVersion(executable, oldVersion, async (logs) => {
    await expect.poll(logs, { timeout: 60_000 }).toMatch(
      /sha512 checksum mismatch after full download|ready to install on quit/,
    );
    assert.doesNotMatch(logs(), /ready to install on quit/, "The updater accepted a damaged download");
    assert(servedRange, "The updater did not try a differential download of the damaged file");
    assert(requestedFullArtifact, "The updater did not try a full download of the damaged file");
  });
  damageArtifact = false;
  process.stdout.write("TigerDuck refused the damaged download.\n");
}

async function verifyUpdate(mode) {
  servedBlockmaps.clear();
  missingOldBlockmap = false;
  servedRange = false;
  rejectedRange = false;
  requestedFullArtifact = false;
  await waitForVersion(executable, oldVersion, async (logs) => {
    await expect.poll(logs, { timeout: 60_000 }).toContain(
      `TigerDuck update ${newVersion} ready to install on quit`,
    );
    if (mode === "full") {
      if (windows) assert(missingOldBlockmap, "The local feed did not return 404 for the old blockmap");
      else assert(rejectedRange, "The local feed did not reject the AppImage byte range");
      assert(requestedFullArtifact, "The updater did not request the full update artifact");
      assert(!servedRange, "The local feed served update byte ranges during the full download");
      return;
    }
    if (windows) {
      for (const version of [oldVersion, newVersion]) {
        const blockmap = `/${artifact(version)}.blockmap`;
        assert(servedBlockmaps.has(blockmap), `The local feed did not serve ${blockmap}`);
      }
    }
    assert(servedRange, "The local feed did not serve any update byte ranges");
    assert(!requestedFullArtifact, "The updater requested the full update artifact");
  });
  if (windows) {
    // NSIS replaces the executable before it finishes extracting the app resources.
    const installer = basename(artifact(newVersion), ".exe");
    await expect.poll(async () => {
      try {
        const { stdout } = await exec("powershell.exe", [
          "-NoProfile", "-Command", [
            "if (-not (Get-Process -Name $env:TEST_TIGERDUCK_INSTALLER -ErrorAction SilentlyContinue)) {",
            "(Get-Item -LiteralPath $env:TEST_TIGERDUCK_EXE).VersionInfo.FileVersion",
            "}",
          ].join(" "),
        ], { env: { ...env, TEST_TIGERDUCK_EXE: executable, TEST_TIGERDUCK_INSTALLER: installer } });
        return stdout.trim();
      } catch {
        return undefined;
      }
    }, { timeout: 60_000 }).toBe(newVersion);
  }
  await waitForVersion(executable, newVersion);
  process.stdout.write(`TigerDuck ${newVersion} installed and launched after the ${mode} download.\n`);
}
