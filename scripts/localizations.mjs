import { readdir, readFile } from "node:fs/promises";
import { URL } from "node:url";
import { developmentLocale, systemFallbackLocale, translationKeys } from "../src/shared/localization.mts";

// Keep the release coverage floor independent of the alias and source inputs.
const requiredSourceLocales = [
  "bg", "bn", "ca", "cs", "da", "de", "el", "en", "en-GB", "es", "et", "fi", "fil",
  "fr", "gu", "hi", "hr", "hu", "id", "is", "it", "ja", "kk", "kn", "ko", "lt", "lv",
  "ml", "mr", "ms", "nl", "no", "pa", "pl", "pt-BR", "pt-PT", "ro", "ru", "sk", "sl",
  "sr", "sv", "ta", "te", "th", "tr", "uk", "vi", "yue-HK", "zh-Hans", "zh-Hant",
];
const requiredAliases = [
  "en-AU", "en-CA", "en-IN", "es-MX", "fr-CA", "pt", "zh-TW", "zh-HK", "zh-MO", "zh-CN", "zh-SG", "nb", "no",
];
// Pinned upstream abbreviations, names, format-only strings and shared words.
// Match the key, text and existing source locales so new English copies still fail.
const sharedEnglishSource = new URL("./shared-english-translations.json", import.meta.url);
const appleKeys = new Set(["calendar_semester_end", "calendar_semester_start", "settings_sync_toggle_label"]);
const pendingDesktopKeys = new Set([
  // #262: "Login failed" makes a student who can still use the school services retry a valid password.
  "desktop_backend_unavailable",
  // The owner-approved #218 message makes clear that pausing sharing preserves the pairing.
  "desktop_sync_off_pen_pals_message",
  "desktop_show_in_folder", "desktop_forum_reply_hint", "desktop_school_password_not_saved", "desktop_sign_out_failed",
  // The Mac prompt names the Mac app; on Windows and Linux the student must be sent to their phone instead.
  "desktop_pen_pal_pair_on_phone",
  // SwiftUI supplies these strings to the Mac app through ContentUnavailableView.search.
  "information_system_no_results", "information_system_no_results_hint", "information_system_no_results_query",
]);
const pendingSource = new URL("./pending-desktop-translations.json", import.meta.url);

async function readJson(path) {
  const source = await readFile(path, "utf8");
  const parsed = JSON.parse(source);
  // JSON.parse accepts repeated members and keeps the last one. Scan the valid
  // document's tokens before relying on the parsed entries.
  const objects = [];
  let property;
  for (const [token, member] of source.matchAll(/("(?:[^"\\]|\\[\s\S])*")\s*:|"(?:[^"\\]|\\[\s\S])*"|[{}]/g)) {
    if (token === "{") objects.push({ property, keys: new Set() });
    else if (token === "}") objects.pop();
    else if (member) {
      const key = JSON.parse(member);
      const object = objects.at(-1);
      if (object.keys.has(key)) {
        const location = object.property ? ` (${object.property})` : "";
        throw new Error(`Duplicate JSON key ${key} in ${path}${location}`);
      }
      object.keys.add(key);
      property = key;
      continue;
    }
    property = undefined;
  }
  return parsed;
}

function normalizeTranslation(value) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function checkPendingDuplicates(locale, pending, shared, apple) {
  const shippedKeysByValue = new Map();
  for (const [key, value] of [...Object.entries(shared ?? {}), ...Object.entries(apple ?? {})]) {
    if (typeof value !== "string" || !value.trim()) continue;
    const normalized = normalizeTranslation(value);
    if (!shippedKeysByValue.has(normalized)) shippedKeysByValue.set(normalized, new Set());
    shippedKeysByValue.get(normalized).add(key);
  }
  const pendingKeysByValue = new Map();
  const language = locale === "en" ? "English" : locale;
  for (const [key, value] of Object.entries(pending)) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`Missing translation ${key} in ${locale}.json (temporary desktop text)`);
    }
    const normalized = normalizeTranslation(value);
    for (const shippedKey of shippedKeysByValue.get(normalized) ?? []) {
      if (shippedKey !== key) {
        throw new Error(`Pending ${language} translation ${key} duplicates shipped translation ${shippedKey}`);
      }
    }
    const duplicate = pendingKeysByValue.get(normalized);
    if (duplicate) throw new Error(`Pending ${language} translation ${key} duplicates pending translation ${duplicate}`);
    pendingKeysByValue.set(normalized, key);
  }
}

function parameters(value) {
  const signature = [];
  let implicit = 0;
  for (const [token, explicit, type] of value.matchAll(/%%|%(?:([1-9]\d*)\$)?(lld|[@sdfi])/g)) {
    if (token !== "%%") signature.push(`${explicit ?? `implicit-${++implicit}`}:${type}`);
  }
  return signature.sort().join(", ");
}

function checkSourceText(catalogs, sharedEnglish) {
  const english = catalogs.get(systemFallbackLocale);
  for (const [locale, messages] of catalogs) {
    for (const [key, value] of Object.entries(messages)) {
      const expected = parameters(english[key]);
      const actual = parameters(value);
      if (actual !== expected) {
        throw new Error(`Parameter mismatch for ${key} in ${locale}.json (expected [${expected}], found [${actual}])`);
      }
      if (locale === "en" || locale === "en-GB") continue;
      const normalized = normalizeTranslation(value);
      if (normalized !== normalizeTranslation(english[key])) continue;
      const exception = sharedEnglish[key];
      if (exception?.value !== normalized || !exception.locales.includes(locale)) {
        throw new Error(`Unexpected English for ${key} in ${locale}.json`);
      }
    }
  }
}

export async function loadCatalogLabels() {
  const pending = await readJson(pendingSource);
  const catalogs = await Promise.all([developmentLocale, systemFallbackLocale].map(async (locale) => {
    const source = new URL(`../app-translation/source/${locale}.json`, import.meta.url);
    const { shared = {}, apple = {} } = await readJson(source).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      throw new Error("Translation source is missing. Run git submodule update --init --recursive.");
    });
    const desktop = Object.fromEntries([...pendingDesktopKeys].flatMap((key) => {
      const shipped = appleKeys.has(key) ? apple[key] : shared[key];
      const value = pending[locale]?.[key];
      return shipped == null && typeof value === "string" ? [[key, value]] : [];
    }));
    return [shared, apple, desktop];
  }));
  return catalogs.flat();
}

export async function generateLocalizations({ checkPendingRetirement = false } = {}) {
  const source = "app-translation/source";
  const files = await readdir(source).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    throw new Error("Translation source is missing. Run git submodule update --init --recursive.");
  });
  const filesByLocale = new Map(files.filter((name) => name.endsWith(".json"))
    .map((file) => [file.slice(0, -5), file]));
  for (const locale of requiredSourceLocales) {
    if (!filesByLocale.has(locale)) throw new Error(`Missing source locale ${locale}`);
  }
  const pending = await readJson(pendingSource);
  const sharedEnglish = await readJson(sharedEnglishSource);
  const upstreamPendingKeys = new Set(
    [...pendingDesktopKeys, ...Object.values(pending).flatMap(Object.keys)].filter((key) => translationKeys.includes(key)),
  );
  const catalogs = new Map();
  for (const [locale, file] of filesByLocale) {
    const { shared, apple } = await readJson(`${source}/${file}`);
    checkPendingDuplicates(locale, pending[locale] ?? {}, shared, apple);
    const messages = Object.fromEntries(translationKeys.map((key) => {
      // The desktop feature uses the school-system wording specified for Chinese.
      const sharedKey = key === "feature_information_system" && (locale === "zh-Hant" || locale === "zh-Hans")
        ? "settings_account_ntust_system" : key;
      const shipped = appleKeys.has(key) ? apple?.[key] : shared?.[sharedKey];
      if (typeof shipped !== "string" || !shipped.trim()) upstreamPendingKeys.delete(key);
      const value = pendingDesktopKeys.has(key)
        ? shipped ?? pending[locale]?.[key]
        : shipped;
      if (typeof value !== "string" || !value.trim()) {
        throw new Error(`Missing translation ${key} in ${file}`);
      }
      return [key, value];
    }));
    catalogs.set(locale, messages);
  }

  checkSourceText(catalogs, sharedEnglish);
  const { apple } = await readJson("app-translation/config/locales.json");
  for (const alias of requiredAliases) {
    if (!Object.hasOwn(apple.aliases, alias)) throw new Error(`Missing locale alias ${alias}`);
  }
  const locales = new Map(catalogs);
  for (const [alias, sourceLocale] of Object.entries(apple.aliases)) {
    if (!catalogs.has(sourceLocale)) {
      throw new Error(`Locale alias ${alias} refers to missing source ${sourceLocale}`);
    }
    if (catalogs.has(alias) && alias !== sourceLocale) {
      throw new Error(`Locale alias ${alias} shadows source locale ${alias}`);
    }
    locales.set(alias, catalogs.get(sourceLocale));
  }

  if (checkPendingRetirement && upstreamPendingKeys.size) {
    throw new Error(`Retire temporary translations now supplied by upstream: ${[...upstreamPendingKeys].join(", ")}`);
  }

  return Object.fromEntries(locales);
}
