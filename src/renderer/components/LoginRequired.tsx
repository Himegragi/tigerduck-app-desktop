import { LockKeyhole } from "lucide-react";
import type { TranslationKey } from "../../shared/localization.mjs";
import { useMessages } from "../localization";

export interface SchoolPageProps {
  studentId: string | null;
  onLogin: () => void;
}

export function LoginRequired({ messageKey, onLogin }: Pick<SchoolPageProps, "onLogin"> & { messageKey: TranslationKey }) {
  const messages = useMessages();
  return (
    <div className="empty-state">
      <LockKeyhole size={30} aria-hidden="true" />
      <h2>{messages.common_not_signed_in}</h2>
      <p>{messages[messageKey]}</p>
      <button className="school-button primary" type="button" onClick={onLogin}>{messages.action_sign_in}</button>
    </div>
  );
}

export function SchoolSessionExpiredPrompt({ onLogin, className = "school-service-error" }: Pick<SchoolPageProps, "onLogin"> & { className?: string }) {
  const messages = useMessages();
  return (
    <p className={className} role="alert">
      {messages.error_session_expired}{" "}
      <button type="button" onClick={onLogin}>{messages.action_sign_in_again}</button>
    </p>
  );
}
