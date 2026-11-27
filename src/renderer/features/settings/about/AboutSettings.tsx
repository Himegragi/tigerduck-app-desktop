import { useEffect, useState } from "react";
import { useMessages } from "../../../localization";
import "./about-settings.css";

/** Mac's About tab (MacAboutSettingsView): who the app is, and which version this is. */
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
      <p className="about-copyright">{messages.desktop_about_copyright}</p>
    </>
  );
}
