import type { Messages } from "../../../shared/localization.mjs";
import { scoreHistoryErrorMessages, type ScoreHistoryError } from "../../../shared/score-history";
import { formatMessage } from "../../localization";

/** Mac's text for a failed score read; a rejected sign-in quotes the school's reason when it gives one. */
export function scoreErrorText(messages: Messages, error: ScoreHistoryError, reason?: string) {
  if (error === "sign-in-failed" && reason) return formatMessage(messages.error_sso_sign_in_failed_with_reason, reason);
  return messages[scoreHistoryErrorMessages[error]];
}
