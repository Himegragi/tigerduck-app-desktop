import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { _electron } from "@playwright/test";

const [image, keyring] = process.argv.slice(2);
if (!image || !["absent", "present"].includes(keyring)) {
  throw new Error("Usage: node tests/linux-appimage.mjs <AppImage> <absent|present>");
}

const profile = await mkdtemp(join(tmpdir(), "tigerduck-appimage-"));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

try {
  const desktop = await _electron.launch({
    executablePath: resolve(image),
    args: [`--user-data-dir=${profile}`],
    chromiumSandbox: true,
    env,
    timeout: 60_000,
  });
  try {
    const page = await desktop.firstWindow({ timeout: 30_000 });
    await page.locator("#root > *").first().waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(await page.title(), "TigerDuck");
    const storage = await desktop.evaluate(({ safeStorage }) => {
      const backend = safeStorage.getSelectedStorageBackend();
      const usable = backend !== "basic_text" && safeStorage.isEncryptionAvailable();
      if (!usable) return { backend, usable, roundTrip: false };
      const sample = "TigerDuck AppImage smoke test";
      const decrypted = safeStorage.decryptString(safeStorage.encryptString(sample));
      return { backend, usable, roundTrip: decrypted === sample };
    });
    assert.equal(storage.usable, keyring === "present");
    if (keyring === "present") {
      assert.equal(storage.backend, "gnome_libsecret");
      assert.equal(storage.roundTrip, true);
    }
    process.stdout.write(`TigerDuck AppImage opened with keyring ${keyring} (${storage.backend})\n`);
  } finally {
    await desktop.close();
  }
} finally {
  await rm(profile, { recursive: true, force: true });
}
