import { useId, useState } from "react";
import { useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

export function CourseAbbreviationSettings() {
  const messages = useMessages();
  const headingId = useId();
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.settings_section_abbreviation}</h2>
      <AbbreviationSwitch setting="useEnglishCourseAbbreviation" label={messages.settings_use_english_course_abbreviation} />
      <AbbreviationSwitch setting="useEnglishClassroomAbbreviation" label={messages.settings_use_english_classroom_abbreviation} />
    </section>
  );
}

function AbbreviationSwitch({ setting, label }: {
  setting: "useEnglishCourseAbbreviation" | "useEnglishClassroomAbbreviation";
  label: string;
}) {
  const messages = useMessages();
  const settings = useDeviceSettings();
  // The switch shows the student's choice while it saves, then the stored value again.
  const [saving, setSaving] = useState<boolean>();
  const [saveFailed, setSaveFailed] = useState(false);

  async function changeAbbreviation(show: boolean) {
    setSaving(show);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting(setting, show);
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
          checked={saving ?? settings?.[setting] ?? true}
          disabled={!settings || saving !== undefined}
          onChange={(event) => void changeAbbreviation(event.target.checked)}
        />
      </label>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </>
  );
}
