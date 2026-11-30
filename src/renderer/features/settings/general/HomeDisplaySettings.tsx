import { useEffect, useId, useState } from "react";
import { useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

/** Mac's General ▸ Home section: whether Home shows assignment due times in full. */
export function HomeDisplaySettings() {
  const messages = useMessages();
  const settings = useDeviceSettings();
  // The switch shows the student's choice while it saves, then the stored value again.
  const [saving, setSaving] = useState<boolean>();
  const [saveFailed, setSaveFailed] = useState(false);
  const headingId = useId();

  // The save reply and the settings broadcast can reach the renderer in either order.
  useEffect(() => {
    if (saving !== undefined && settings?.showAbsoluteAssignmentTime === saving) setSaving(undefined);
  }, [saving, settings?.showAbsoluteAssignmentTime]);

  async function changeShowFullDueDate(show: boolean) {
    setSaving(show);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting("showAbsoluteAssignmentTime", show);
    } catch {
      setSaveFailed(true);
      setSaving(undefined);
    }
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.feature_home}</h2>
      <label className="settings-row">
        {messages.settings_home_full_due_date}
        <input
          type="checkbox"
          role="switch"
          checked={saving ?? settings?.showAbsoluteAssignmentTime ?? false}
          disabled={!settings || saving !== undefined}
          onChange={(event) => void changeShowFullDueDate(event.target.checked)}
        />
      </label>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </section>
  );
}
