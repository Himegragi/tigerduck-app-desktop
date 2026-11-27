import { useEffect, useState } from "react";
import { useMessages } from "../../../localization";

/** The About tab's version row, carried over from the first version's settings page. */
export function VersionSettings() {
  const messages = useMessages();
  const [version, setVersion] = useState<string | null>();

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => setVersion(null));
  }, []);

  if (!version) return null;
  return (
    <div className="settings-section">
      <div className="settings-row">
        <span>{messages.settings_version}</span>
        <span className="settings-row-value">{version}</span>
      </div>
    </div>
  );
}
