import { app } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { developmentLocale, type Localization, type Messages } from "../shared/localization.mjs";

function localeCandidates(preferred: string): string[] {
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(preferred.replaceAll("_", "-"));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return [];
  }

  const { language, region, script } = locale;
  const candidates = [locale.baseName];
  if (region) {
    const regional = new Intl.Locale(`${language}-${region}`);
    if (!script || regional.maximize().script === script) {
      candidates.push(regional.baseName);
    }
  }
  const likely = locale.maximize();
  if (likely.script) candidates.push(`${language}-${likely.script}`);
  candidates.push(language);
  return candidates;
}

export async function getSystemLocalization(): Promise<Localization> {
  const source = await readFile(join(__dirname, "localizations.json"), "utf8");
  const catalogs = new Map<string, Messages>(Object.entries(JSON.parse(source)));
  for (const preferred of app.getPreferredSystemLanguages()) {
    for (const locale of localeCandidates(preferred)) {
      const messages = catalogs.get(locale);
      if (messages) return { locale, messages };
    }
  }

  const messages = catalogs.get(developmentLocale);
  if (!messages) throw new Error(`Missing development locale ${developmentLocale}`);
  return { locale: developmentLocale, messages };
}
