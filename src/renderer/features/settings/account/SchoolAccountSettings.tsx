import { useState } from "react";
import { useMessages } from "../../../localization";
import type { SettingsSectionProps } from "../settings-tabs";

/** The Account tab's school account row, as on the first version's settings page. */
export function SchoolAccountSettings({ studentId, onLogin }: SettingsSectionProps) {
  const messages = useMessages();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  // Every window, this one included, leaves the signed-in state when the sign-out broadcast arrives.
  async function signOut() {
    setSigningOut(true);
    setSignOutFailed(false);
    try {
      await window.tigerDuck.signOut();
    } catch {
      setSignOutFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  if (studentId === undefined) return null;
  return (
    <div className="settings-section">
      <div className="settings-row">
        <span>{messages.settings_account_ntust_system}</span>
        {studentId ? (
          <span className="settings-row-value">
            <span>{studentId}</span>
            <button className="school-button" type="button" onClick={signOut} disabled={signingOut}>
              {messages.action_sign_out}
            </button>
          </span>
        ) : (
          <button className="school-button" type="button" onClick={onLogin}>{messages.action_sign_in}</button>
        )}
      </div>
      {signOutFailed && <p className="school-login-error" role="alert">{messages.desktop_sign_out_failed}</p>}
    </div>
  );
}
