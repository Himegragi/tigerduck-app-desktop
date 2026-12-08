import { useEffect, useState, type RefObject } from "react";
import { TriangleAlert } from "lucide-react";
import { useMessages } from "../../localization";
import { FocusReturn } from "./FocusReturn";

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
