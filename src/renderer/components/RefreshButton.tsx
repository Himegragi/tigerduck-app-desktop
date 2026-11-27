import { RefreshCw } from "lucide-react";
import { useMessages } from "../localization";
import "./refresh-button.css";

/** The toolbar's Refresh button, next to the status dot as on the Mac app. */
export function RefreshButton({ disabled, onRefresh }: { disabled: boolean; onRefresh: () => void }) {
  const messages = useMessages();
  return (
    <button
      type="button"
      className="refresh-button"
      aria-label={messages.desktop_action_refresh}
      title={messages.desktop_action_refresh}
      disabled={disabled}
      onClick={onRefresh}
    >
      <RefreshCw size={16} aria-hidden="true" />
    </button>
  );
}
