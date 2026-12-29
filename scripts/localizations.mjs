import { readdir, readFile } from "node:fs/promises";
import { URL } from "node:url";
import { developmentLocale, systemFallbackLocale, translationKeys } from "../src/shared/localization.mts";

const minimumLocales = 60;
const appleKeys = new Set(["calendar_semester_end", "calendar_semester_start", "settings_sync_toggle_label"]);
const pendingDesktopKeys = new Set([
  // Mac's app-translation 97a46d12 already ships this key.
  "bulletin_sign_in_required_message",
  // Mac's app-translation 97a46d12 already ships these keys (#218); the desktop message
  // below is desktop-only owner wording (sharing pauses, pairing remains), not Mac's.
  "action_turn_off", "sync_off_pen_pals_title", "desktop_sync_off_pen_pals_message",
  "desktop_show_in_folder", "desktop_forum_reply_hint", "desktop_school_password_not_saved", "desktop_sign_out_failed",
  // The Mac prompt names the Mac app; on Windows and Linux the student must be sent to their phone instead.
  "desktop_pen_pal_pair_on_phone",
  // SwiftUI supplies these strings to the Mac app through ContentUnavailableView.search.
  "information_system_no_results", "information_system_no_results_hint", "information_system_no_results_query",
]);
// The older pin uses the same wording for these distinct controls and statuses.
const allowedDuplicateTranslations = new Set([
  "en:action_turn_off:first_trigger_flip_to_library_turn_off",
  "zh-Hant:action_turn_off:action_close",
  "zh-Hant:action_turn_off:common_disabled",
  "zh-Hant:action_turn_off:settings_sync_status_off",
]);
const pendingSource = new URL("./pending-desktop-translations.json", import.meta.url);

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function normalizeTranslation(value) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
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
      const value = pending[locale]?.[key] ?? pending.en?.[key];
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
  const pending = await readJson(pendingSource);
  const upstreamPendingKeys = new Set(
    [...pendingDesktopKeys, ...Object.values(pending).flatMap(Object.keys)].filter((key) => translationKeys.includes(key)),
  );
  const catalogs = new Map();
  for (const file of files.filter((name) => name.endsWith(".json"))) {
    const locale = file.slice(0, -5);
    const { shared, apple } = await readJson(`${source}/${file}`);
    if (locale === "en" || locale === developmentLocale) {
      const shippedKeysByValue = new Map();
      for (const [key, value] of [...Object.entries(shared ?? {}), ...Object.entries(apple ?? {})]) {
        if (typeof value !== "string") continue;
        const normalized = normalizeTranslation(value);
        if (!shippedKeysByValue.has(normalized)) shippedKeysByValue.set(normalized, new Set());
        shippedKeysByValue.get(normalized).add(key);
      }
      for (const [key, value] of Object.entries(pending[locale] ?? {})) {
        const shippedKeys = shippedKeysByValue.get(normalizeTranslation(value));
        for (const shippedKey of shippedKeys ?? []) {
          if (shippedKey === key || allowedDuplicateTranslations.has(`${locale}:${key}:${shippedKey}`)) continue;
          const language = locale === "en" ? "English" : locale;
          throw new Error(`Pending ${language} translation ${key} duplicates shipped translation ${shippedKey}`);
        }
      }
    }
    const messages = Object.fromEntries(translationKeys.map((key) => {
      // The desktop feature uses the school-system wording specified for Chinese.
      const sharedKey = key === "feature_information_system" && (locale === "zh-Hant" || locale === "zh-Hans")
        ? "settings_account_ntust_system" : key;
      const shipped = appleKeys.has(key) ? apple?.[key] : shared?.[sharedKey];
      if (typeof shipped !== "string" || !shipped.trim()) upstreamPendingKeys.delete(key);
      const value = pendingDesktopKeys.has(key)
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
  if (!locales.has(systemFallbackLocale)) {
    throw new Error(`Missing system fallback locale ${systemFallbackLocale}`);
  }
  if (checkPendingRetirement && upstreamPendingKeys.size) {
    throw new Error(`Retire temporary translations now supplied by upstream: ${[...upstreamPendingKeys].join(", ")}`);
  }

  return Object.fromEntries(locales);
}
