import { useEffect, useState } from "react";
import { useMessages } from "../../localization";

export function SettingsPage() {
  const messages = useMessages();
  const [version, setVersion] = useState<string | null>();

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => setVersion(null));
  }, []);

  const value = version === undefined
    ? messages.desktop_settings_version_loading
    : version ?? messages.desktop_settings_version_load_failed;

  return (
    <dl className="settings-list">
      <dt>{messages.settings_version}</dt>
      <dd>{value}</dd>
    </dl>
  );
}
