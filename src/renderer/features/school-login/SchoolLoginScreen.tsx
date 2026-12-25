import { ChevronLeft, Eye, EyeOff, GraduationCap } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SchoolLoginError } from "../../../shared/desktop-api";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { ConfirmAlert } from "../../components/ConfirmAlert";
import { useDeviceSettings } from "../../device-settings";
import { useMessages } from "../../localization";
import { signOutMessage } from "../../school-account";
import "./school-login.css";
import { useScreenCaptureProtection } from "./screen-capture-protection";

const errorKeys: Record<SchoolLoginError, TranslationKey> = {
  "invalid-credentials": "error_sso_sign_in_failed",
  "school-unavailable": "error_invalid_server_response",
  unreachable: "error_network_unavailable",
};

type SchoolLoginScreenProps = {
  initialStudentId?: string;
} & (
  | { onBack: () => void; onSkip?: never }
  | { onSkip: () => void; onBack?: never }
);

// Follows MacLoginView: shown in place of the app until the student signs in or skips. When another
// page asks for sign-in, the same screen offers Back instead of skipping. A successful sign-in reaches
// every window through `onSchoolAccountChanged`, which is what closes this screen.
export function SchoolLoginScreen({ initialStudentId, onBack, onSkip }: SchoolLoginScreenProps) {
  const messages = useMessages();
  const studentId = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SchoolLoginError>();
  // The student ID a confirmed account change will sign in as, while the alert asks.
  const [changingTo, setChangingTo] = useState<{ id: string; typed: string; message: string }>();
  // Like MacLoginView's switch, it shows and changes this computer's TigerSync setting, which every
  // sign-out turns off. A choice made before that setting loads is kept for this screen.
  const storedTigerSync = useDeviceSettings()?.cloudSyncEnabled;
  const [tigerSyncChoice, setTigerSyncChoice] = useState<boolean>();
  const tigerSyncEnabled = tigerSyncChoice ?? storedTigerSync ?? true;
  // Read when the request leaves, which is after `submit` has asked about the account.
  const latestTigerSync = useRef(tigerSyncEnabled);
  useEffect(() => {
    latestTigerSync.current = tigerSyncEnabled;
  }, [tigerSyncEnabled]);
  // Like MacLoginView, no switch while a student is signed in.
  const signingInAgain = initialStudentId !== undefined;
  useScreenCaptureProtection();

  // Only as the screen appears: a sign-out during a sign-in must not move the focus.
  const startsAtPassword = useRef(!!initialStudentId);
  useEffect(() => {
    (startsAtPassword.current ? password.current : studentId.current)?.focus();
  }, []);

  useEffect(() => {
    if (!onBack || pending || changingTo) return;
    const goBack = (event: KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    };
    document.addEventListener("keydown", goBack);
    return () => document.removeEventListener("keydown", goBack);
  }, [onBack, pending, changingTo]);

  // Like MacLoginView, the fields and the switch stay usable while signing in. The request carries what
  // was typed when it was asked for; the main process takes the switch's latest position.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = studentId.current?.value.trim();
    const typed = password.current?.value;
    if (pending || !id || !typed) return;
    setPending(true);
    setError(undefined);
    const signedIn = await window.tigerDuck.getSchoolStudentId().catch(() => undefined);
    if (signedIn !== null && signedIn !== id.toUpperCase()) {
      const message = await signOutMessage(messages);
      if (message) {
        setPending(false);
        setChangingTo({ id, typed, message });
        return;
      }
    }
    await signIn(id, typed);
  }

  async function signIn(id: string, typed: string) {
    const passwordInput = password.current;
    if (!passwordInput) return;
    setPending(true);
    setError(undefined);
    setShowPassword(false);
    try {
      // Like MacLoginView, a sign-in that fails keeps the password, masked, so the student corrects it
      // or sends it again. A successful one clears it, as does leaving the screen, which drops the field.
      const response = await window.tigerDuck.signInToSchool(id, typed, latestTigerSync.current);
      if (response.ok) passwordInput.value = "";
      else if (response.error !== "busy") setError(response.error);
    } catch {
      setError("school-unavailable");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="school-login" aria-labelledby="school-login-subtitle">
      {onBack && (
        <button type="button" className="school-login-back" onClick={onBack} disabled={pending}>
          <ChevronLeft size={18} aria-hidden="true" />
          {messages.action_back}
        </button>
      )}
      <div className="school-login-content">
        <div className="school-login-heading">
          <GraduationCap size={52} aria-hidden="true" />
          <h1>{messages.app_name}</h1>
          <p id="school-login-subtitle">{messages.desktop_sign_in_subtitle}</p>
        </div>
        <form onSubmit={submit}>
          <input ref={studentId} aria-label={messages.sign_in_student_id} placeholder={messages.sign_in_student_id}
            autoComplete="username" maxLength={128} autoCapitalize="characters" spellCheck={false}
            defaultValue={initialStudentId} required
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              password.current?.focus();
            }} />
          <div className="password-field">
            <input ref={password} aria-label={messages.sign_in_password} placeholder={messages.sign_in_password}
              autoComplete="current-password" maxLength={4096} spellCheck={false}
              type={showPassword ? "text" : "password"} required />
            <button type="button" className="password-visibility"
              aria-label={showPassword ? messages.password_hide : messages.password_show}
              onClick={() => setShowPassword((visible) => !visible)}>
              {showPassword ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />}
            </button>
          </div>
          {error && <p className="school-login-error" role="alert">{messages[errorKeys[error]]}</p>}
          <button type="submit" className="school-button primary school-login-submit" disabled={pending}>
            {pending ? messages.browser_sign_in_working : messages.action_sign_in}
          </button>
        </form>
        {!signingInAgain && (
          <div className="school-login-tigersync">
            <label>
              {messages.settings_sync_toggle_label}
              <input type="checkbox" role="switch" checked={tigerSyncEnabled}
                aria-describedby="school-login-tigersync-description"
                onChange={(event) => {
                  const enabled = event.target.checked;
                  latestTigerSync.current = enabled;
                  setTigerSyncChoice(enabled);
                  void window.tigerDuck.setDeviceSetting("cloudSyncEnabled", enabled).catch(() => {});
                }} />
            </label>
            <p id="school-login-tigersync-description">{messages.settings_sync_brief_description}</p>
          </div>
        )}
        <button type="button" className="school-login-link" onClick={() => void window.tigerDuck.openServerStatus().catch(() => {})}>
          {messages.settings_check_server_status}
        </button>
        {onSkip && (
          <button type="button" className="school-login-link" onClick={onSkip} disabled={pending}>
            {messages.onboarding_skip_for_now}
          </button>
        )}
      </div>
      <p className="school-login-disclaimer">{messages.desktop_sign_in_disclaimer}</p>
      {changingTo && (
        <ConfirmAlert
          title={messages.sign_in_change_account_title}
          message={changingTo.message}
          confirmLabel={messages.action_change}
          onConfirm={() => {
            setChangingTo(undefined);
            void signIn(changingTo.id, changingTo.typed);
          }}
          onCancel={() => setChangingTo(undefined)}
        />
      )}
    </main>
  );
}
