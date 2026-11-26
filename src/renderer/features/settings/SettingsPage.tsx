import { useEffect, useState } from "react";

export function SettingsPage() {
  const [version, setVersion] = useState("載入中…");

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => {
      setVersion("無法取得版本");
    });
  }, []);

  return (
    <dl className="settings-list">
      <dt>應用程式版本</dt>
      <dd>{version}</dd>
    </dl>
  );
}
