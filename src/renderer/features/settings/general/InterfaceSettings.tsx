import { useId, useState } from "react";
import { systemLanguage } from "../../../../shared/localization.mjs";
import { useLocalization } from "../../../localization";

/** Mac's General ▸ Interface section: the app language. */
export function InterfaceSettings() {
  const { language, locale, messages, supportedLocales } = useLocalization();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const headingId = useId();
  const pickerId = useId();
  const collator = new Intl.Collator(locale, { numeric: true });
  const languages = supportedLocales.map((tag) => ({ tag, name: nativeName(tag) }))
    .sort((a, b) => collator.compare(a.name, b.name));

  async function changeLanguage(nextLanguage: string) {
    setSaving(true);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setAppLanguage(nextLanguage);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.desktop_settings_section_interface}</h2>
      <div className="settings-row">
        <label htmlFor={pickerId}>{messages.settings_language}</label>
        <select
          id={pickerId}
          value={language}
          disabled={saving}
          onChange={(event) => void changeLanguage(event.target.value)}
        >
          {/* Mac's "Follow system (Fallback English)" would be wrong here: the desktop falls back to
              TigerDuck's development language. The shared theme label is a generic "Follow system". */}
          <option value={systemLanguage}>{messages.settings_theme_system}</option>
          {languages.map(({ tag, name }) => (
            <option key={tag} value={tag} lang={tag}>{name}</option>
          ))}
        </select>
      </div>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </section>
  );
}

// Like the Mac app, each language is named in itself, with its first letter capitalised.
function nativeName(tag: string) {
  const name = new Intl.DisplayNames(tag, { type: "language", languageDisplay: "standard" }).of(tag) ?? tag;
  return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
}
