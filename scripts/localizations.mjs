import { readdir, readFile } from "node:fs/promises";
import { URL } from "node:url";
import { developmentLocale, translationKeys } from "../src/shared/localization.mts";

const minimumLocales = 60;
const appleKeys = new Set(["calendar_semester_end", "calendar_semester_start"]);
// These warnings explain desktop credential storage and incomplete local cleanup.
const desktopWarningKeys = new Set(["desktop_school_password_not_saved", "desktop_sign_out_failed"]);

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

export async function generateLocalizations() {
  const source = "app-translation/source";
  const files = await readdir(source).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    throw new Error("Translation source is missing. Run git submodule update --init --recursive.");
  });
  const pending = await readJson(new URL("./pending-desktop-translations.json", import.meta.url));
  const catalogs = new Map();
  for (const file of files.filter((name) => name.endsWith(".json"))) {
    const locale = file.slice(0, -5);
    const { shared, apple } = await readJson(`${source}/${file}`);
    if (locale === "en") {
      const readable = {
        ...shared,
        ...Object.fromEntries([...appleKeys].map((key) => [key, apple?.[key]])),
      };
      const shippedKeysByValue = new Map(Object.entries(readable).map(([key, value]) => [value, key]));
      for (const [key, value] of Object.entries(pending.en ?? {})) {
        const shippedKey = shippedKeysByValue.get(value);
        if (shippedKey !== undefined) {
          throw new Error(`Pending English translation ${key} duplicates shipped translation ${shippedKey}`);
        }
      }
    }
    const messages = Object.fromEntries(translationKeys.map((key) => {
      const shipped = appleKeys.has(key) ? apple?.[key] : shared?.[key];
      const value = desktopWarningKeys.has(key)
        ? shipped ?? pending[locale]?.[key] ?? pending.en?.[key]
        : shipped;
      if (typeof value !== "string" || !value.trim()) {
        throw new Error(`Missing translation ${key} in ${file}`);
      }
      return [key, value];
    }));
    catalogs.set(locale, messages);
  }

  const { apple } = await readJson("app-translation/config/locales.json");
  const locales = new Map(catalogs);
  for (const [alias, sourceLocale] of Object.entries(apple.aliases)) {
    if (!catalogs.has(sourceLocale)) {
      throw new Error(`Locale alias ${alias} refers to missing source ${sourceLocale}`);
    }
    locales.set(alias, catalogs.get(sourceLocale));
  }

  if (locales.size < minimumLocales) {
    throw new Error(`Generated ${locales.size} locale(s). At least ${minimumLocales} are required.`);
  }
  if (!locales.has(developmentLocale)) {
    throw new Error(`Missing development locale ${developmentLocale}`);
  }

  return Object.fromEntries(locales);
}
