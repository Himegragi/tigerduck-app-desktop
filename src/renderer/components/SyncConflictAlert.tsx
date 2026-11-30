import { useEffect, useId, useRef } from "react";
import { useMessages } from "../localization";
import "./sync-conflict-alert.css";

/** Fills `%1$s`, `%2$s`, … the way the Apple app's format strings expect. */
export function formatMessage(template: string, ...values: string[]) {
  return template.replace(/%(\d)\$[sd]/g, (match, position: string) => values[Number(position) - 1] ?? match);
}

/**
 * Mirrors the Mac app's "Sync Conflict" alert. The student has to pick a side: Escape does not close
 * it, as the Mac alert has no cancel button.
 */
export function SyncConflictAlert({ message, onAnswer }: { message: string; onAnswer: (keepLocal: boolean) => void }) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} role="alertdialog" className="sync-conflict-alert"
      aria-labelledby={title} aria-describedby={description}
      onCancel={(event) => event.preventDefault()}>
      <h2 id={title}>{messages.sync_conflict_title}</h2>
      <p id={description} className="sync-conflict-message">{message}</p>
      <div className="sync-conflict-actions">
        <button type="button" onClick={() => onAnswer(false)}>{messages.sync_conflict_use_server}</button>
        <button type="button" onClick={() => onAnswer(true)}>{messages.sync_conflict_use_local}</button>
      </div>
    </dialog>
  );
}
