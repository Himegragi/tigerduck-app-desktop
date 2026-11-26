import { useEffect, useState } from "react";
import type { SchoolPageProps } from "../../components/LoginRequired";

export function SettingsPage({ studentId, onLogin }: SchoolPageProps) {
  const [version, setVersion] = useState("載入中…");

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => {
      setVersion("無法取得版本");
    });
  }, []);

  return (
    <>
      <dl className="settings-list">
        <dt>學校帳號</dt>
        <dd>{studentId ?? <button className="school-button" type="button" onClick={onLogin}>前往登入</button>}</dd>
      </dl>
      <dl className="settings-list">
        <dt>應用程式版本</dt>
        <dd>{version}</dd>
      </dl>
    </>
  );
}
