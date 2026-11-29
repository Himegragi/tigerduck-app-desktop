import { useId, useState } from "react";
import { useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

export function TimetableDisplaySettings() {
  const messages = useMessages();
  const settings = useDeviceSettings();
  // The switch shows the student's choice while it saves, then the stored value again.
  const [saving, setSaving] = useState<boolean>();
  const [saveFailed, setSaveFailed] = useState(false);
  const headingId = useId();

  async function changeShowAllPeriods(show: boolean) {
    setSaving(show);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting("alwaysShowAllPeriods", show);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.feature_class_table}</h2>
      <label className="settings-row">
        {messages.settings_class_table_all_periods}
        <input
          type="checkbox"
          role="switch"
          checked={saving ?? settings?.alwaysShowAllPeriods ?? false}
          disabled={!settings || saving !== undefined}
          onChange={(event) => void changeShowAllPeriods(event.target.checked)}
        />
      </label>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </section>
  );
}
