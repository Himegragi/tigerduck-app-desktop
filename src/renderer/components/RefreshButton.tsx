import { LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useMessages } from "../localization";
import "./refresh-button.css";

/**
 * The toolbar's Refresh button, next to the status dot as on the Mac app. Like the Mac button's ⌘R,
 * Ctrl+R presses it while it is on screen and enabled.
 */
export function RefreshButton({ disabled, refreshing, canHurry, help, onRefresh }: {
  disabled?: boolean;
  refreshing?: boolean;
  canHurry?: boolean;
  help?: string;
  onRefresh: () => void;
}) {
  const messages = useMessages();
  const button = useRef<HTMLButtonElement>(null);
  const latest = useRef(onRefresh);
  // Before the page can take a key, so that Ctrl+R never runs an earlier render's callback, which
  // would ignore it on a page that has just finished loading.
  useLayoutEffect(() => {
    latest.current = onRefresh;
  });
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key.toLowerCase() !== "r" || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      event.preventDefault();
      // The sign-in screen hides the page underneath, and with it this button.
      const current = button.current;
      if (event.repeat || !current || current.disabled || !current.checkVisibility()) return;
      latest.current();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <button
      ref={button}
      type="button"
      className="refresh-button"
      aria-label={messages.desktop_action_refresh}
      title={help ?? messages.desktop_action_refresh}
      aria-busy={refreshing || undefined}
      disabled={disabled || (refreshing && !canHurry)}
      onClick={onRefresh}
    >
      {refreshing ? <LoaderCircle size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
    </button>
  );
}
