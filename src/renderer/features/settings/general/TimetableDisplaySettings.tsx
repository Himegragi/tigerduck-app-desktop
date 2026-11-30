import { useId, useState } from "react";
import { defaultDeviceSettings } from "../../../../shared/device-settings";
import { setDeviceSetting, useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

type DisplaySetting = "showClassroomInClassTable" | "outlineRequiredCourses" | "alwaysShowAllPeriods";

function DisplaySwitch({ setting, label }: { setting: DisplaySetting; label: string }) {
  const messages = useMessages();
  const settings = useDeviceSettings();
  // The switch shows the student's choice while it saves, then the stored value again.
  const [saving, setSaving] = useState<boolean>();
  const [saveFailed, setSaveFailed] = useState(false);

  async function changeSetting(show: boolean) {
    setSaving(show);
    setSaveFailed(false);
    try {
      await setDeviceSetting(setting, show);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <>
      <label className="settings-row">
        {label}
        <input
          type="checkbox"
          role="switch"
          checked={saving ?? settings?.[setting] ?? defaultDeviceSettings[setting]}
          disabled={!settings || saving !== undefined}
          onChange={(event) => void changeSetting(event.target.checked)}
        />
      </label>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </>
  );
}

export function TimetableDisplaySettings() {
  const messages = useMessages();
  const headingId = useId();
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.feature_class_table}</h2>
      <DisplaySwitch setting="showClassroomInClassTable" label={messages.settings_class_table_show_classroom} />
      <DisplaySwitch setting="outlineRequiredCourses" label={messages.settings_class_table_outline_required} />
      <DisplaySwitch setting="alwaysShowAllPeriods" label={messages.settings_class_table_all_periods} />
    </section>
  );
}
