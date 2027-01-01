import { useEffect, useId, useRef } from "react";
import { useMessages } from "../../../localization";
import "../../../components/sync-conflict-alert.css";
import "./tigersync-settings.css";

/**
 * The alert Mac shows before the last sharing device turns TigerSync or course sync off
 * (#218): the destructive action turns off, Cancel keeps the setting and the sharing.
 * Escape is Cancel, as the Mac alert's cancel button is.
 */
export function SyncOffAlert({ title, message, onTurnOff, onCancel }: {
  title: string;
  message: string;
  onTurnOff: () => void;
  onCancel: () => void;
}) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const description = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} role="alertdialog" className="sync-conflict-alert"
      aria-labelledby={heading} aria-describedby={description}
      onCancel={(event) => { event.preventDefault(); onCancel(); }}>
      <h2 id={heading}>{title}</h2>
      <p id={description} className="sync-conflict-message">{message}</p>
      <div className="sync-conflict-actions">
        <button type="button" className="sync-off-turn-off" onClick={onTurnOff}>
          {messages.action_turn_off}
        </button>
        <button type="button" onClick={onCancel}>{messages.action_cancel}</button>
      </div>
    </dialog>
  );
}

/** Mac's follow-up when the backend did not take a confirmed turn-off: the switch stays on. */
export function SyncOffFailedAlert({ onConfirm }: { onConfirm: () => void }) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} role="alertdialog" className="sync-conflict-alert"
      aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); onConfirm(); }}>
      <h2 id={heading}>{messages.error_network_unavailable}</h2>
      <div className="sync-conflict-actions">
        <button type="button" onClick={onConfirm}>{messages.action_confirm}</button>
      </div>
    </dialog>
  );
}
