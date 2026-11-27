import { useEffect, useState } from "react";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { useMessages } from "../../localization";
import { TigerSyncSettings } from "./TigerSyncSettings";

export function SettingsPage({ studentId, onLogin, onSignedOut }: SchoolPageProps & { onSignedOut: () => void }) {
  const messages = useMessages();
  const [version, setVersion] = useState<string | null>();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  useEffect(() => {
    void window.tigerDuck.getAppVersion().then(setVersion, () => setVersion(null));
  }, []);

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

  return (
    <>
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
      {version && (
        <dl className="settings-list">
          <dt>{messages.settings_version}</dt>
          <dd>{version}</dd>
        </dl>
      )}
    </>
  );
}
