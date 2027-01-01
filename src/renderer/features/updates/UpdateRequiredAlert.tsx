import { useEffect, useRef, useState } from "react";
import { useMessages } from "../../localization";
import "./update-required.css";

// Mirrors the Mac app's UpdateRequiredAlert: it does not block the app, and
// once dismissed it stays hidden until the next launch.
export function UpdateRequiredAlert() {
  const messages = useMessages();
  const [updateRequired, setUpdateRequired] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const open = updateRequired && !acknowledged;

  useEffect(() => {
    const unsubscribe = window.tigerDuck.onUpdateRequired(() => setUpdateRequired(true));
    void window.tigerDuck.getUpdateRequired().then((required) => {
      if (required) setUpdateRequired(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    return () => element.close();
  }, [open]);

  if (!open) return null;
  return (
    <dialog ref={dialog} role="alertdialog" className="update-required-alert"
      aria-labelledby="update-required-title" aria-describedby="update-required-message"
      onCancel={(event) => {
        event.preventDefault();
        setAcknowledged(true);
      }}>
      <h2 id="update-required-title">{messages.update_required_title}</h2>
      <p id="update-required-message">{messages.update_required_message}</p>
      <div className="update-required-actions">
        <button type="button" onClick={() => setAcknowledged(true)}>{messages.action_got_it}</button>
        <button type="button" autoFocus onClick={() => {
          setAcknowledged(true);
          void window.tigerDuck.openTigerDuckWebsite().catch(() => {});
        }}>
          {messages.update_required_action}
        </button>
      </div>
    </dialog>
  );
}
