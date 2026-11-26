import { useState } from "react";
import { isAssignmentPersonalMark, type AssignmentPersonalMark } from "../../../shared/assignment-personal-marks";
import { useLocalization } from "../../localization";

interface Props {
  mark: AssignmentPersonalMark | undefined;
  onChange: (mark: AssignmentPersonalMark | null) => Promise<void>;
}

export function AssignmentPersonalMarkSelect({ mark, onChange }: Props) {
  const { messages } = useLocalization();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(value: string) {
    setSaving(true);
    setFailed(false);
    try {
      await onChange(isAssignmentPersonalMark(value) ? value : null);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="assignment-personal-mark">
      <label>
        <span className="assignment-field-label">{messages.desktop_assignment_personal_mark}</span>
        <select value={mark ?? ""} disabled={saving} onChange={(event) => void save(event.target.value)}>
          <option value="">{messages.desktop_assignment_personal_mark_none}</option>
          <option value="locally_completed">{messages.desktop_assignment_personal_mark_completed}</option>
          <option value="archived">{messages.desktop_assignment_personal_mark_archived}</option>
        </select>
      </label>
      {failed && <p role="alert">{messages.desktop_assignment_personal_mark_save_failed}</p>}
    </div>
  );
}
