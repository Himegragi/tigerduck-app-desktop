import { useId } from "react";
import { useMessages } from "../../../localization";

/**
 * Mac's first TigerSync row: the app always fetches semester dates, the calendar and announcements,
 * so the switch is shown on and cannot be turned off.
 */
export function TigerSyncEssentials() {
  const messages = useMessages();
  const footer = useId();
  return (
    <>
      <label>
        <input type="checkbox" role="switch" checked disabled readOnly aria-describedby={footer} />
        {messages.sync_essential_toggle}
      </label>
      <p id={footer}>{messages.sync_essential_footer}</p>
    </>
  );
}
