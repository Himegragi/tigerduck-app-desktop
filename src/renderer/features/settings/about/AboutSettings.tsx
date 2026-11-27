import { SquareArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { useMessages } from "../../../localization";
import "./about-settings.css";

/** The About tab's browser links, in the Mac app's order. */
const links: readonly { label: TranslationKey; open: () => Promise<void> }[] = [
  { label: "settings_official_website", open: () => window.tigerDuck.openTigerDuckWebsite() },
  { label: "settings_feedback_bug_report", open: () => window.tigerDuck.openAboutLink("feedback") },
  { label: "settings_privacy_policy", open: () => window.tigerDuck.openAboutLink("privacy-policy") },
  { label: "settings_delete_account", open: () => window.tigerDuck.openAboutLink("delete-account") },
];

/** Mac's About tab (MacAboutSettingsView): who the app is, which version this is, and where to learn more. */
export function AboutSettings() {
  const messages = useMessages();
  const [version, setVersion] = useState<string>();

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => {});
  }, []);

  return (
    <>
      <section className="settings-section about-identity">
        <h2>{messages.app_name}</h2>
        {/* Mac shows "x (build)"; the desktop app has one version number and no build number. */}
        {version && <p>{messages.desktop_about_version_value.replace("%1$s", () => version)}</p>}
        <p>{messages.desktop_about_subtitle}</p>
      </section>
      <section className="settings-section">
        <ul className="about-list">
          {links.map(({ label, open }) => (
            <li key={label}>
              <button type="button" className="about-link" onClick={() => void open().catch(() => {})}>
                {messages[label]}
                <SquareArrowUpRight size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <p className="about-copyright">{messages.desktop_about_copyright}</p>
    </>
  );
}
