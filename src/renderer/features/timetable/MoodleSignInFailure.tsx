import { useState, type RefObject } from "react";
import { TriangleAlert } from "lucide-react";
import { formatMessage, useMessages } from "../../localization";
import { FocusReturn } from "./FocusReturn";

/**
 * What Mac shows a Moodle page with nothing saved when the school refused the password, or the app is
 * waiting before posting it again: its text for the rejected sign-in, and a retry. A retry during the
 * wait posts nothing.
 */
export function MoodleSignInFailure({ reason, icon, progressLabel, retry, returnFocus }: {
  /** The school's own words for refusing the password; none while the app is waiting. */
  reason?: string;
  /** Mac puts a warning sign above the message, except under a discussion's posts. */
  icon: boolean;
  /** The name of the page, for the progress shown while a retry runs. */
  progressLabel?: string;
  retry: () => Promise<void>;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const messages = useMessages();
  const [retrying, setRetrying] = useState(false);
  return <FocusReturn returnTo={returnFocus} className="moodle-sign-in-failure">
    {retrying ? <progress aria-label={progressLabel} /> : <>
      {icon && <TriangleAlert aria-hidden="true" />}
      <p role="alert">{reason ? formatMessage(messages.error_moodle_sso_rejected_with_reason, reason)
        : messages.error_moodle_sso_rejected}</p>
    </>}
    {/* Mac shows only the progress while retrying. The button stays, unseen, to keep the focus. */}
    <button type="button" aria-disabled={retrying} className={retrying ? "unseen" : undefined} onClick={() => {
      if (retrying) return;
      setRetrying(true);
      void retry().finally(() => setRetrying(false));
    }}>{messages.action_retry}</button>
  </FocusReturn>;
}
