import { BadgeCheck, LogOut, UserKey } from "lucide-react";
import { useId, useState } from "react";
import { ConfirmAlert } from "../../../components/ConfirmAlert";
import { useMessages } from "../../../localization";
import { signOutMessage } from "../../../school-account";
import type { SettingsSectionProps } from "../settings-tabs";
import "./account-settings.css";

/**
 * Mac's Account ▸ NTUST section (MacAccountSettingsView.swift): whether the student is signed in to
 * the school, never which student ID, with the button to sign in or out.
 */
export function SchoolAccountSettings({ studentId, onLogin }: SettingsSectionProps) {
  const messages = useMessages();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const headingId = useId();

  async function requestSignOut() {
    setSigningOut(true);
    setSignOutFailed(false);
    // A check that fails asks first rather than risk deleting the data without warning.
    const message = await signOutMessage(messages);
    if (message) {
      setSigningOut(false);
      setConfirmation(message);
    } else {
      await signOut();
    }
  }

  // Every window, this one included, leaves the signed-in state when the sign-out broadcast arrives.
  async function signOut() {
    setConfirmation("");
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
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.desktop_settings_section_ntust}</h2>
      <div className="account-group">
        {studentId ? (
          <>
            <div className="settings-row">
              <span className="account-signed-in">
                <BadgeCheck size={18} aria-hidden="true" />
                {messages.desktop_settings_signed_in_ntust}
              </span>
            </div>
            <div className="settings-row">
              <button className="account-button destructive" type="button" onClick={requestSignOut} disabled={signingOut || !!confirmation}>
                <LogOut size={16} aria-hidden="true" />
                {messages.action_sign_out}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="settings-row">
              <span className="account-signed-out">{messages.common_not_signed_in}</span>
            </div>
            <div className="settings-row">
              <button className="account-button" type="button" onClick={onLogin}>
                <UserKey size={16} aria-hidden="true" />
                {messages.action_sign_in}
              </button>
            </div>
          </>
        )}
      </div>
      {signOutFailed && <p className="school-login-error" role="alert">{messages.desktop_sign_out_failed}</p>}
      {confirmation && studentId && (
        <ConfirmAlert title={messages.action_sign_out} message={confirmation}
          confirmLabel={messages.action_sign_out} onConfirm={() => void signOut()} onCancel={() => setConfirmation("")} />
      )}
    </section>
  );
}
