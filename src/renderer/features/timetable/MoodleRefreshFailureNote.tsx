import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { FocusReturn } from "./FocusReturn";

/**
 * What Mac shows over a Moodle page's saved content when updating it fails: a short note for three
 * seconds, closed by clicking it. Only a failure that comes while the page is open raises it.
 */
export function MoodleRefreshFailureNote({ failures, note, returnFocus }: {
  /** How many updates of this page have failed. */
  failures: number;
  /** What to say of the latest one; none when Mac would say nothing. */
  note?: { text: string; icon: ReactNode };
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const [shown, setShown] = useState<{ failure: number; text: string; icon: ReactNode }>();
  const seen = useRef(failures);
  useEffect(() => {
    if (failures > seen.current && note) setShown({ failure: failures, ...note });
    seen.current = failures;
    // The note says what was wrong when the update failed, whatever the page knows later.
  }, [failures]);
  const failure = shown?.failure;
  useEffect(() => {
    if (failure === undefined) return;
    const timer = window.setTimeout(() => setShown(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [failure]);
  return <div className="moodle-refresh-note" aria-live="polite">
    {shown && <FocusReturn returnTo={returnFocus} className="moodle-refresh-note-card">
      <button type="button" onClick={() => setShown(undefined)}>
        {shown.icon}{shown.text}
      </button>
    </FocusReturn>}
  </div>;
}
