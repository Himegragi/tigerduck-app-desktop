import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SchoolLoginError } from "../../../shared/desktop-api";
import "./school-login.css";

const errorMessages: Record<SchoolLoginError, string> = {
  "invalid-credentials": "學號或密碼錯誤。",
  "school-unavailable": "學校系統維護中或回應異常，請稍後再試。",
  unreachable: "連不上學校系統，請檢查網路連線後再試。",
};

interface SchoolLoginDialogProps {
  onClose: () => void;
  onSignedIn: (studentId: string) => void;
}

export function SchoolLoginDialog({ onClose, onSignedIn }: SchoolLoginDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const studentId = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SchoolLoginError>();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    studentId.current?.focus();
    return () => element?.close();
  }, []);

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
      if (response.ok) onSignedIn(response.studentId);
      else setError(response.error);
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
        if (!pending) onClose();
      }}
    >
      <h2 id="school-login-title">登入學校帳號</h2>
      <form onSubmit={submit}>
        <label htmlFor="school-student-id">學號</label>
        <input ref={studentId} id="school-student-id" autoComplete="username" maxLength={128}
          autoCapitalize="characters" spellCheck={false} required disabled={pending} />
        <label htmlFor="school-password">學校密碼</label>
        <div className="password-field">
          <input ref={password} id="school-password" autoComplete="current-password" maxLength={4096}
            type={showPassword ? "text" : "password"} required disabled={pending} />
          <button type="button" className="school-button" disabled={pending}
            onClick={() => setShowPassword((visible) => !visible)}>
            {showPassword ? "隱藏密碼" : "顯示密碼"}
          </button>
        </div>
        {error && <p className="school-login-error" role="alert">{errorMessages[error]}</p>}
        <div className="school-login-actions">
          <button type="button" className="school-button" onClick={onClose} disabled={pending}>取消</button>
          <button type="submit" className="school-button primary" disabled={pending}>
            {pending ? "登入中…" : "登入"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
