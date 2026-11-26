import { useEffect, useState } from "react";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { useMessages } from "../../localization";

export function SettingsPage({ studentId, onLogin, onSignedOut }: SchoolPageProps & { onSignedOut: () => void }) {
  const messages = useMessages();
  const [version, setVersion] = useState<string | null>();

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => setVersion(null));
  }, []);

  const value = version === undefined
    ? messages.desktop_settings_version_loading
    : version ?? messages.desktop_settings_version_load_failed;

  return (
    <>
      <dl className="settings-list">
        <dt>{messages.settings_account_ntust_system}</dt>
        <dd>
          {studentId ? (
            <>
              <span>{studentId}</span>{" "}
              <button className="school-button" type="button" onClick={async () => {
                await window.tigerDuck.signOut();
                onSignedOut();
              }}>{messages.action_sign_out}</button>
            </>
          ) : (
            <button className="school-button" type="button" onClick={onLogin}>{messages.action_sign_in}</button>
          )}
        </dd>
      </dl>
      <dl className="settings-list">
        <dt>{messages.settings_version}</dt>
        <dd>{value}</dd>
      </dl>
    </>
  );
}
