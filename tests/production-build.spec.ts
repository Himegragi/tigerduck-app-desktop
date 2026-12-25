import { expect as baseExpect, test as baseTest, type ElectronApplication } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "./fixtures/network";

baseTest("production application assets omit test settings and the simulated keystore", async () => {
  const dist = resolve(__dirname, "../dist");
  const files = await readdir(dist, { recursive: true, withFileTypes: true });
  for (const file of files.filter((entry) => entry.isFile())) {
    const path = join(file.parentPath, file.name);
    const settings = (await readFile(path, "utf8"))
      .match(/TIGERDUCK_TEST_[A-Z_]+|TigerDuck test keystore|setDefaultCACertificates/g) ?? [];
    baseExpect(settings, path).toEqual([]);
  }
});

/** Requests `origin` from the main process and reports the status or the TLS error code. */
function reach(desktop: ElectronApplication, origin: string) {
  return desktop.evaluate(async (_electron, url) => {
    try {
      return `HTTP ${(await fetch(url)).status}`;
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      return cause instanceof Error && "code" in cause ? String(cause.code) : String(error);
    }
  }, origin);
}

test.use({ networkTls: true });

test.describe("HTTPS fake servers", () => {
  test("are trusted by a test build", async ({ desktop, backendOrigin, schoolOrigin }) => {
    expect(await reach(desktop, backendOrigin)).toBe("HTTP 404");
    expect(await reach(desktop, schoolOrigin)).toBe("HTTP 404");
  });

  test.describe("in a production build", () => {
    test.use({ desktopBuild: "production" });

    test("are refused because the test certificate authority is ignored", async ({ desktop, backendOrigin, schoolOrigin }) => {
      expect(await reach(desktop, backendOrigin)).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
      expect(await reach(desktop, schoolOrigin)).toBe("UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    });
  });
});
