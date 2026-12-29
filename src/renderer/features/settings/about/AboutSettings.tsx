import { AppWindow, ArrowUpRight, ChevronRight, SquareArrowUpRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { AboutLink } from "../../../../shared/about-links";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { useMessages } from "../../../localization";
import "./about-settings.css";

/** The About tab's browser links, in the Mac app's order. */
const links: readonly { label: TranslationKey; open: () => Promise<void> }[] = [
  { label: "settings_check_server_status", open: () => window.tigerDuck.openServerStatus() },
  { label: "settings_official_website", open: () => window.tigerDuck.openTigerDuckWebsite() },
  { label: "settings_feedback_bug_report", open: () => window.tigerDuck.openAboutLink("feedback") },
  { label: "settings_privacy_policy", open: () => window.tigerDuck.openAboutLink("privacy-policy") },
  { label: "settings_delete_account", open: () => window.tigerDuck.openAboutLink("delete-account") },
];

/** As on Mac, show the organization first, followed by the current app and the other projects. */
const repositories: readonly { link: AboutLink; slug: string; description: TranslationKey }[] = [
  { link: "source-organization", slug: "tigerduck-app", description: "source_code_picker_org_description" },
  { link: "source-desktop", slug: "tigerduck-app-desktop", description: "source_code_picker_current_app_badge" },
  { link: "source-apple", slug: "tigerduck-app", description: "source_code_picker_repo_apple_description" },
  { link: "source-android", slug: "tigerduck-app-android", description: "source_code_picker_repo_android_description" },
  { link: "source-translation", slug: "app-translation", description: "source_code_picker_repo_translation_description" },
  { link: "source-name-abbr", slug: "name-abbr", description: "source_code_picker_repo_name_abbr_description" },
  { link: "source-web", slug: "tigerduck-web", description: "source_code_picker_repo_web_description" },
];

function open(link: () => Promise<void>) {
  void link().catch(() => {});
}

/** Mac's About tab (MacAboutSettingsView): who the app is, which version this is, and where to learn more. */
export function AboutSettings() {
  const messages = useMessages();
  const [version, setVersion] = useState<string>();
  const [showingSource, setShowingSource] = useState(false);
  const sourceToggleId = useId();
  const sourceListId = useId();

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
          {links.map(({ label, open: link }) => (
            <li key={label}>
              <button type="button" className="about-link" onClick={() => open(link)}>
                {messages[label]}
                <SquareArrowUpRight size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            {/* Mac opens its licences window from here, marked with a window rather than a browser arrow. */}
            <button type="button" className="about-link" onClick={() => open(() => window.tigerDuck.openLicensesWindow())}>
              {messages.settings_open_source_licenses}
              <AppWindow size={14} aria-hidden="true" />
            </button>
          </li>
        </ul>
      </section>
      <section className="settings-section">
        <div className="about-list">
          {/* Like Mac's DisclosureGroup, the list starts collapsed. */}
          <button
            type="button"
            id={sourceToggleId}
            className="about-disclosure"
            aria-expanded={showingSource}
            aria-controls={sourceListId}
            onClick={() => setShowingSource(!showingSource)}
          >
            <ChevronRight size={14} aria-hidden="true" />
            {messages.settings_view_source_code}
          </button>
          {showingSource && (
            <ul className="about-repositories" id={sourceListId} aria-labelledby={sourceToggleId}>
              {repositories.map(({ link, slug, description }) => (
                <li key={link}>
                  <button type="button" className="about-repository" onClick={() => open(() => window.tigerDuck.openAboutLink(link))}>
                    <span>
                      <span className="about-repository-slug">{slug}</span>
                      <span className={link === "source-desktop" ? "about-current-app" : "about-repository-description"}>
                        {messages[description]}
                      </span>
                    </span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <p className="about-copyright">{messages.desktop_about_copyright}</p>
    </>
  );
}
