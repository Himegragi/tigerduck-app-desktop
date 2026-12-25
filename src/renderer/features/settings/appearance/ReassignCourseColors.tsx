import { useState } from "react";
import { ConfirmAlert } from "../../../components/ConfirmAlert";
import { useMessages } from "../../../localization";

export function ReassignCourseColors() {
  const messages = useMessages();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    setConfirming(false);
    setSaving(true);
    setFailed(false);
    try {
      await window.tigerDuck.reassignCourseColors();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return <section className="settings-section">
    <button type="button" disabled={saving} onClick={() => setConfirming(true)}>
      {messages.settings_reset_course_colors}
    </button>
    {confirming && <ConfirmAlert title={messages.settings_reset_course_colors_confirm_title}
      message={messages.settings_reset_course_colors_confirm_message} confirmLabel={messages.action_confirm}
      onConfirm={() => void confirm()} onCancel={() => setConfirming(false)} />}
    {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
  </section>;
}
