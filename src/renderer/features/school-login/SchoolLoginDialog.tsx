import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SchoolLoginError, SchoolLoginSuccess } from "../../../shared/desktop-api";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { useMessages } from "../../localization";
import "./school-login.css";

const errorKeys: Record<SchoolLoginError, TranslationKey> = {
  "invalid-credentials": "error_sso_sign_in_failed",
  "school-unavailable": "error_invalid_server_response",
  unreachable: "error_network_unavailable",
};

type SchoolLoginDialogProps = {
  initialStudentId?: string;
  onSignedIn: (result: SchoolLoginSuccess) => void;
} & (
  | { onClose: () => void; onSkip?: never }
  | { onSkip: () => void; onClose?: never }
);

export function SchoolLoginDialog({ initialStudentId, onClose, onSignedIn, onSkip }: SchoolLoginDialogProps) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const studentId = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SchoolLoginError>();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    (initialStudentId ? password.current : studentId.current)?.focus();
    return () => element?.close();
  }, [initialStudentId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = studentId.current?.value.trim();
    const passwordInput = password.current;
    if (pending || !id || !passwordInput?.value) return;

    setPending(true);
    setError(undefined);
    setShowPassword(false);
    const submittedPassword = passwordInput.value;
    passwordInput.value = "";
    try {
      const response = await window.tigerDuck.signInToSchool(id, submittedPassword);
      if (response.ok) onSignedIn(response);
      else if (response.error !== "busy") setError(response.error);
    } catch {
      setError("school-unavailable");
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="school-login"
      aria-labelledby="school-login-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose?.();
      }}
    >
      <h2 id="school-login-title">{messages.onboarding_sign_in_button}</h2>
      <form onSubmit={submit}>
        <label htmlFor="school-student-id">{messages.sign_in_student_id}</label>
        <input ref={studentId} id="school-student-id" autoComplete="username" maxLength={128}
          autoCapitalize="characters" spellCheck={false} defaultValue={initialStudentId} required disabled={pending} />
        <label htmlFor="school-password">{messages.sign_in_password}</label>
        <div className="password-field">
          <input ref={password} id="school-password" autoComplete="current-password" maxLength={4096}
            type={showPassword ? "text" : "password"} required disabled={pending} />
          <button type="button" className="school-button" disabled={pending}
            onClick={() => setShowPassword((visible) => !visible)}>
            {showPassword ? messages.password_hide : messages.password_show}
          </button>
        </div>
        {error && <p className="school-login-error" role="alert">{messages[errorKeys[error]]}</p>}
        <div className="school-login-actions">
          <button type="button" className="school-button" onClick={onSkip ?? onClose} disabled={pending}>
            {onSkip ? messages.onboarding_skip_for_now : messages.action_cancel}
          </button>
          <button type="submit" className="school-button primary" disabled={pending}>
            {pending ? messages.browser_sign_in_working : messages.action_sign_in}
          </button>
        </div>
      </form>
    </dialog>
  );
}
