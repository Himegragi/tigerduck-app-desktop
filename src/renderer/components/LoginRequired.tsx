import { LockKeyhole } from "lucide-react";
import type { TranslationKey } from "../../shared/localization.mjs";
import { useMessages } from "../localization";

export function LoginRequired({ messageKey }: { messageKey: TranslationKey }) {
  const messages = useMessages();
  return (
    <div className="empty-state">
      <LockKeyhole size={30} aria-hidden="true" />
      <h2>{messages.common_not_signed_in}</h2>
      <p>{messages[messageKey]}</p>
    </div>
  );
}
