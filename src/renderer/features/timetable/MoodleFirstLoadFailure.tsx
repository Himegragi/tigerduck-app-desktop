import type { ReactNode, RefObject } from "react";
import { useMessages } from "../../localization";
import { FocusReturn } from "./FocusReturn";

/**
 * What Mac shows a Moodle page with nothing saved when its update failed: the message and a retry.
 * While any update runs, asked for here or not, only the progress shows.
 */
export function MoodleFirstLoadFailure({ message, icon, refreshing, progress, retry, returnFocus }: {
  message: string;
  /** The sign above the message; Mac puts none under a discussion's posts. */
  icon?: ReactNode;
  refreshing: boolean;
  /** What shows while an update runs. */
  progress: ReactNode;
  retry: () => Promise<void>;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const messages = useMessages();
  return <FocusReturn returnTo={returnFocus} className="moodle-first-load-failure">
    {refreshing ? progress : <>
      {icon}
      <p role="alert">{message}</p>
    </>}
    {/* Mac shows only the progress while retrying. The button stays, unseen, to keep the focus. */}
    <button type="button" aria-disabled={refreshing} className={refreshing ? "unseen" : undefined} onClick={() => {
      if (!refreshing) void retry();
    }}>{messages.action_retry}</button>
  </FocusReturn>;
}
