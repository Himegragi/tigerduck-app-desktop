import { useId, useState } from "react";
import { classroomDisplayModes, type ClassroomDisplayMode } from "../../../../shared/device-settings";
import { useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

export function CourseAbbreviationSettings() {
  const messages = useMessages();
  const headingId = useId();
  const settings = useDeviceSettings();
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.settings_section_abbreviation}</h2>
      <AbbreviationSwitch setting="useEnglishCourseAbbreviation" label={messages.settings_use_english_course_abbreviation} />
      <AbbreviationSwitch setting="useEnglishClassroomAbbreviation" label={messages.settings_use_english_classroom_abbreviation} />
      {settings?.useEnglishClassroomAbbreviation && <ClassroomModePicker mode={settings.classroomMandarinDisplay} />}
    </section>
  );
}

function ClassroomModePicker({ mode }: { mode: ClassroomDisplayMode }) {
  const messages = useMessages();
  const id = useId();
  const [saving, setSaving] = useState<ClassroomDisplayMode>();
  const [saveFailed, setSaveFailed] = useState(false);

  async function change(next: ClassroomDisplayMode) {
    setSaving(next);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting("classroomMandarinDisplay", next);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(undefined);
    }
  }

  return <>
    <div className="settings-row">
      <label htmlFor={id}>{messages.settings_classroom_mandarin_display}</label>
      <select id={id} value={saving ?? mode} disabled={saving !== undefined}
        onChange={event => void change(event.target.value as ClassroomDisplayMode)}>
        {classroomDisplayModes.map(option => <option key={option} value={option}>
          {messages[`settings_classroom_mandarin_display_${option}`]}
        </option>)}
      </select>
    </div>
    {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
  </>;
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
