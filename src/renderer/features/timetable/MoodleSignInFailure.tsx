import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { TriangleAlert } from "lucide-react";
import { formatMessage, useMessages } from "../../localization";

/**
 * Hands the focus to `returnTo` when what holds it goes away, so that the panel's shortcuts keep
 * reaching it.
 */
function FocusReturn({ returnTo, className, children }: {
  returnTo: RefObject<HTMLElement | null>;
  className: string;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = container.current;
    return () => {
      if (element?.contains(document.activeElement)) returnTo.current?.focus({ preventScroll: true });
    };
  }, [returnTo]);
  return <div ref={container} className={className}>{children}</div>;
}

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

/**
 * What Mac shows over a Moodle page's saved content when updating it fails: a short note for three
 * seconds, closed by clicking it. Only a failure that comes while the page is open raises it.
 */
export function MoodleRefreshFailureNote({ failures, returnFocus }: {
  /** How many updates of this page have failed. */
  failures: number;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const messages = useMessages();
  const [dismissed, setDismissed] = useState(failures);
  const shown = failures > dismissed;
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setDismissed(failures), 3000);
    return () => window.clearTimeout(timer);
  }, [shown, failures]);
  return <div className="moodle-refresh-note" aria-live="polite">
    {shown && <FocusReturn returnTo={returnFocus} className="moodle-refresh-note-card">
      <button type="button" onClick={() => setDismissed(failures)}>
        <TriangleAlert size={16} aria-hidden="true" />{messages.course_moodle_refresh_failed}
      </button>
    </FocusReturn>}
  </div>;
}
