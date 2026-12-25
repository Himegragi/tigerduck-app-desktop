import { app } from "electron";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { systemFallbackLocale, systemLanguage, type Localization, type Messages } from "../shared/localization.mjs";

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

function resolveSystemLocale(catalogs: Map<string, Messages>): string {
  for (const preferred of app.getPreferredSystemLanguages()) {
    for (const locale of localeCandidates(preferred)) {
      if (catalogs.has(locale)) return locale;
    }
  }
  return systemFallbackLocale;
}

export class AppLocalization {
  private pending = Promise.resolve();

  private constructor(
    private readonly catalogs: Map<string, Messages>,
    private readonly file: string,
    private language: string,
  ) {}

  static async load(): Promise<AppLocalization> {
    const file = join(app.getPath("userData"), "app-language");
    const [source, saved] = await Promise.all([
      readFile(join(__dirname, "localizations.json"), "utf8"),
      readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") console.error("Unable to read the app language", error);
        return systemLanguage;
      }),
    ]);
    const catalogs = new Map<string, Messages>(Object.entries(JSON.parse(source)));
    return new AppLocalization(catalogs, file, catalogs.has(saved) ? saved : systemLanguage);
  }

  getCurrent(): Localization {
    const language = this.language;
    const locale = language === systemLanguage ? resolveSystemLocale(this.catalogs) : language;
    const messages = this.catalogs.get(locale);
    if (!messages) throw new Error(`Missing locale ${locale}`);
    return { language, locale, messages, supportedLocales: [...this.catalogs.keys()] };
  }

  setLanguage(language: unknown): Promise<Localization> {
    if (typeof language !== "string" || (language !== systemLanguage && !this.catalogs.has(language))) {
      throw new Error("Unsupported app language");
    }

    const result = this.pending.then(async () => {
      if (this.language !== language) {
        await mkdir(dirname(this.file), { recursive: true });
        const temporary = `${this.file}.${randomUUID()}.tmp`;
        try {
          await writeFile(temporary, language, { flag: "wx" });
          await rename(temporary, this.file);
        } catch (error) {
          await rm(temporary, { force: true }).catch(() => {});
          throw error;
        }
        this.language = language;
      }
      return this.getCurrent();
    });
    this.pending = result.then(() => {}, () => {});
    return result;
  }
}
