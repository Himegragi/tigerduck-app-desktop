import { useId, useState } from "react";
import { useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

export function CourseAbbreviationSettings() {
  const messages = useMessages();
  const settings = useDeviceSettings();
  // The switch shows the student's choice while it saves, then the stored value again.
  const [saving, setSaving] = useState<boolean>();
  const [saveFailed, setSaveFailed] = useState(false);
  const headingId = useId();

  async function changeAbbreviation(show: boolean) {
    setSaving(show);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting("useEnglishCourseAbbreviation", show);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.settings_section_abbreviation}</h2>
      <label className="settings-row">
        {messages.settings_use_english_course_abbreviation}
        <input
          type="checkbox"
          role="switch"
          checked={saving ?? settings?.useEnglishCourseAbbreviation ?? true}
          disabled={!settings || saving !== undefined}
          onChange={(event) => void changeAbbreviation(event.target.checked)}
        />
      </label>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </section>
  );
}
