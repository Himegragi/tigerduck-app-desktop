import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import process from "node:process";
import { test } from "node:test";
import pending from "./pending-desktop-translations.json" with { type: "json" };

const scenarios = [
  ["missing source", "app-translation/source/fr.json", "", "", "Missing source locale fr"],
  ["blank source text", "app-translation/source/fr.json", "shared", "action_add", "Missing translation action_add in fr.json"],
  ["missing Apple key", "app-translation/source/en.json", "apple", "calendar_semester_start", "Missing translation calendar_semester_start in en.json"],
  ["missing temporary text", "scripts/pending-desktop-translations.json", "fr", "desktop_show_in_folder", "Missing translation desktop_show_in_folder in fr.json"],
  ["duplicate raw text", "app-translation/source/fr.json", "shared", "action_add", "Duplicate JSON key action_add"],
  ["duplicate temporary key", "scripts/pending-desktop-translations.json", "fr", "desktop_show_in_folder", "Duplicate JSON key desktop_show_in_folder"],
  ["duplicate temporary text", "scripts/pending-desktop-translations.json", "fr", "desktop_sign_out_failed", "Pending fr translation desktop_show_in_folder duplicates pending translation desktop_sign_out_failed"],
  ["duplicate shipped text", "app-translation/source/fr.json", "apple", "other_key", "Pending fr translation desktop_show_in_folder duplicates shipped translation other_key"],
  ["wrong parameter", "app-translation/source/fr.json", "shared", "a11y_course_color_swatch", "Parameter mismatch for a11y_course_color_swatch in fr.json"],
  ["unexpected English", "app-translation/source/fr.json", "shared", "action_add", "Unexpected English for action_add in fr.json"],
  ["invalid alias", "app-translation/config/locales.json", "apple", "aliases", "Locale alias fr-CA refers to missing source zz"],
  ["alias shadows source", "app-translation/config/locales.json", "apple", "aliases", "Locale alias fr shadows source locale fr"],
];

for (const [scenario, path, group, key, diagnostic] of scenarios) {
  test(`the translation gate rejects ${scenario} and accepts the correction`, async (t) => {
    const project = await mkdtemp(resolve(tmpdir(), "translation-check-"));
    t.after(() => rm(project, { recursive: true }));
    await Promise.all([mkdir(resolve(project, "scripts")), mkdir(resolve(project, "src/shared"), { recursive: true })]);
    const scripts = ["check-translations.mjs", "localizations.mjs", "quality-result.mjs",
      "pending-desktop-translations.json", "shared-english-translations.json"];
    await Promise.all([
      ...scripts.map((file) => copyFile(`scripts/${file}`, resolve(project, "scripts", file))),
      copyFile("src/shared/localization.mts", resolve(project, "src/shared/localization.mts")),
      cp("app-translation/source", resolve(project, "app-translation/source"), { recursive: true }),
      cp("app-translation/config", resolve(project, "app-translation/config"), { recursive: true }),
    ]);
    const fixture = resolve(project, path);
    const original = await readFile(fixture, "utf8");
    const catalog = JSON.parse(original);
    if (scenario === "missing source") {
      await rm(fixture);
    } else if (scenario === "duplicate raw text" || scenario === "duplicate temporary key") {
      const token = JSON.stringify(key);
      const start = original.indexOf(token, original.indexOf(JSON.stringify(group)));
      await writeFile(fixture, original.slice(0, start) + token + ': "",' + original.slice(start));
    } else {
      const values = catalog[group];
      switch (scenario) {
        case "blank source text": values[key] = " "; break;
        case "duplicate temporary text": values[key] = values.desktop_show_in_folder; break;
        case "duplicate shipped text": values[key] = pending.fr.desktop_show_in_folder.toUpperCase(); break;
        case "wrong parameter": values[key] = "Couleur %1$s"; break;
        case "unexpected English": values[key] = "Add"; break;
        case "invalid alias": values.aliases["fr-CA"] = "zz"; break;
        case "alias shadows source": values.aliases.fr = "en"; break;
        default: delete values[key];
      }
      await writeFile(fixture, JSON.stringify(catalog));
    }

    const summary = resolve(project, "summary.md");
    await writeFile(summary, "");
    const check = () => spawnSync(process.execPath, [resolve(project, "scripts/check-translations.mjs")], {
      cwd: project,
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
      encoding: "utf8",
    });
    const rejected = check();
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.ok(rejected.stderr.includes(diagnostic), rejected.stderr);

    await writeFile(fixture, original);
    const corrected = check();
    assert.equal(corrected.status, 0, corrected.stderr);
    assert.match(await readFile(summary, "utf8"), /Translations .*failed\n- Translations .*passed/);
  });
}
