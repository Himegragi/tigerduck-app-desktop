import { spawnSync } from "node:child_process";
import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import pending from "../scripts/pending-desktop-translations.json";

// eslint-disable-next-line no-empty-pattern
test("the build rejects pending desktop copy that duplicates a shipped English string", async ({}, testInfo) => {
  const project = testInfo.outputPath("project");
  await Promise.all([
    cp("app-translation/source", resolve(project, "app-translation/source"), { recursive: true }),
    cp("app-translation/config", resolve(project, "app-translation/config"), { recursive: true }),
    cp("src", resolve(project, "src"), { recursive: true }),
  ]);
  const english = resolve(project, "app-translation/source/en.json");
  const catalog = JSON.parse(await readFile(english, "utf8"));
  catalog.shared.existing_sign_out_warning = pending.en.desktop_sign_out_failed;
  await writeFile(english, JSON.stringify(catalog));

  const result = spawnSync(process.execPath, [resolve("scripts/build.mjs")], {
    cwd: project,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    "Pending English translation desktop_sign_out_failed duplicates shipped translation existing_sign_out_warning",
  );
});

for (const { label, locale, value, shippedKey } of [
  { label: "Apple-only English copy", locale: "en", value: "Open virtual pass",
    shippedKey: "library_virtual_pass_action_hint" },
  { label: "English copy with different case and spacing", locale: "en", value: "  OPEN\tvirtual   PASS\n",
    shippedKey: "library_virtual_pass_action_hint" },
  { label: "Traditional Chinese copy", locale: "zh-Hant", value: "開啟虛擬入館證",
    shippedKey: "library_virtual_pass_action_hint" },
] as const) {
  // eslint-disable-next-line no-empty-pattern
  test(`the build rejects pending ${label}`, async ({}, testInfo) => {
    const project = testInfo.outputPath("project");
    const scripts = resolve(project, "scripts");
    await Promise.all([
      cp("scripts", scripts, { recursive: true }),
      cp("src", resolve(project, "src"), { recursive: true }),
      cp("app-translation/source", resolve(project, "app-translation/source"), { recursive: true }),
      cp("app-translation/config", resolve(project, "app-translation/config"), { recursive: true }),
    ]);
    await writeFile(resolve(scripts, "pending-desktop-translations.json"), JSON.stringify({
      ...pending,
      [locale]: { ...pending[locale], desktop_sign_out_failed: value },
    }));

    const result = spawnSync(process.execPath, [resolve(scripts, "build.mjs")], {
      cwd: project,
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`translation desktop_sign_out_failed duplicates shipped translation ${shippedKey}`);
  });
}

test("the backend outage notice names the school scores entry as the app labels it", async () => {
  const catalogs = JSON.parse(await readFile("dist/main/localizations.json", "utf8"));
  // #262: these languages quote the label unchanged. Others may inflect it, so containment cannot check them.
  for (const locale of ["bn", "en", "en-GB", "ml", "yue-HK", "zh-Hans", "zh-Hant"]) {
    expect(catalogs[locale].desktop_backend_unavailable, locale).toContain(catalogs[locale].feature_score);
  }
});

test("the desktop build localizes account and pen pal notices in every source language", async () => {
  const source = JSON.parse(await readFile("app-translation/config/locales.json", "utf8"));
  const catalogs = JSON.parse(await readFile("dist/main/localizations.json", "utf8"));
  const locales = (await readdir("app-translation/source"))
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -5));
  for (const locale of locales) {
    for (const key of [
      "desktop_school_password_not_saved",
      "desktop_sign_out_failed",
      "desktop_pen_pal_pair_on_phone",
      "desktop_sync_off_pen_pals_message",
    ]) {
      const value = catalogs[locale][key];
      expect(value, `${locale}: ${key}`).toMatch(/\S/);
      // The same wording is appropriate in both English source locales.
      if (locale === "en-GB") {
        expect(value, `${locale}: ${key}`).toBe(catalogs.en[key]);
      } else if (locale !== "en") {
        expect(value, `${locale}: ${key}`).not.toBe(catalogs.en[key]);
      }
    }
  }
  for (const [alias, locale] of Object.entries(source.apple.aliases)) {
    expect(catalogs[alias], alias).toEqual(catalogs[String(locale)]);
  }
});
