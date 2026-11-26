import { useEffect, useState } from "react";
import { systemLanguage } from "../../../shared/localization.mjs";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
import { TigerSyncSettings } from "./TigerSyncSettings";

export function SettingsPage({ studentId, onLogin, onSignedOut }: SchoolPageProps & { onSignedOut: () => void }) {
  const { language, locale, messages, supportedLocales, onLanguageChanged } = useLocalization();
  const [version, setVersion] = useState<string | null>();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageSaveFailed, setLanguageSaveFailed] = useState(false);
  const languages = supportedLocales.map((tag) => ({
    tag,
    name: new Intl.DisplayNames(tag, { type: "language", languageDisplay: "standard" }).of(tag) ?? tag,
  })).sort((a, b) => a.name.localeCompare(b.name, locale));

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => setVersion(null));
  }, []);

  const value = version === undefined
    ? messages.desktop_settings_version_loading
    : version ?? messages.desktop_settings_version_load_failed;

  async function signOut() {
    setSigningOut(true);
    setSignOutFailed(false);
    try {
      await window.tigerDuck.signOut();
      onSignedOut();
    } catch {
      setSignOutFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  async function changeLanguage(nextLanguage: string) {
    setSavingLanguage(true);
    setLanguageSaveFailed(false);
    try {
      onLanguageChanged(await window.tigerDuck.setAppLanguage(nextLanguage));
    } catch {
      setLanguageSaveFailed(true);
    } finally {
      setSavingLanguage(false);
    }
  }

  return (
    <>
      <dl className="settings-list">
        <dt><label htmlFor="app-language">{messages.settings_language}</label></dt>
        <dd>
          <select
            id="app-language"
            value={language}
            disabled={savingLanguage}
            onChange={(event) => void changeLanguage(event.target.value)}
          >
            {/* The shared theme label is a generic "Follow system" in every catalog. */}
            <option value={systemLanguage}>{messages.settings_theme_system}</option>
            {languages.map(({ tag, name }) => (
              <option key={tag} value={tag} lang={tag}>{name}</option>
            ))}
          </select>
          {languageSaveFailed && <p role="alert">{messages.desktop_settings_language_save_failed}</p>}
        </dd>
      </dl>
      <dl className="settings-list">
        <dt>{messages.settings_account_ntust_system}</dt>
        <dd>
          {studentId ? (
            <>
              <span>{studentId}</span>{" "}
              <button className="school-button" type="button" onClick={signOut} disabled={signingOut}>
                {messages.action_sign_out}
              </button>
              {signOutFailed && (
                <p className="school-login-error" role="alert">{messages.desktop_sign_out_failed}</p>
              )}
            </>
          ) : (
            <button className="school-button" type="button" onClick={onLogin}>{messages.action_sign_in}</button>
          )}
        </dd>
      </dl>
      {studentId && <TigerSyncSettings key={studentId} />}
      <dl className="settings-list">
        <dt>{messages.settings_version}</dt>
        <dd>{value}</dd>
      </dl>
    </>
  );
}
