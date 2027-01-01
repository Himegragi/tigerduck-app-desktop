import { useEffect, useId, useRef } from "react";
import { useMessages } from "../localization";
import "./confirm-alert.css";

interface ConfirmAlertProps {
  title: string;
  message: string;
  /** The label of the button that goes ahead, shown as destructive like the Mac alert's. */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * A modal yes/no alert, like a Mac `.alert` with a destructive button and Cancel. Escape cancels.
 * Cancel takes the focus, so Enter never deletes anything by accident.
 */
export function ConfirmAlert({ title, message, confirmLabel, onConfirm, onCancel }: ConfirmAlertProps) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} role="alertdialog" className="confirm-alert"
      aria-labelledby={titleId} aria-describedby={messageId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}>
      <h2 id={titleId}>{title}</h2>
      <p id={messageId}>{message}</p>
      <div className="confirm-alert-actions">
        <button type="button" autoFocus onClick={onCancel}>{messages.action_cancel}</button>
        <button type="button" className="destructive" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </dialog>
  );
}
