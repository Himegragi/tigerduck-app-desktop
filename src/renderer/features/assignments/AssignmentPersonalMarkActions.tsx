import { useState } from "react";
import type { AssignmentPersonalMark } from "../../../shared/assignment-personal-marks";
import { useLocalization } from "../../localization";

interface Props {
  mark: AssignmentPersonalMark | undefined;
  titleId: string;
  onChange: (mark: AssignmentPersonalMark | null) => Promise<void>;
}

export function AssignmentPersonalMarkActions({ mark, titleId, onChange }: Props) {
  const { messages } = useLocalization();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(value: AssignmentPersonalMark | null) {
    setSaving(true);
    setFailed(false);
    try {
      await onChange(value);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="assignment-personal-mark">
      {mark ? (
        <button type="button" className="assignment-action" aria-describedby={titleId}
          disabled={saving} onClick={() => void save(null)}>
          {mark === "archived" ? messages.assignment_ignore_undo : messages.assignment_mark_complete_undo}
        </button>
      ) : (
        <>
          <button type="button" className="assignment-action" aria-describedby={titleId}
            disabled={saving} onClick={() => void save("locally_completed")}>
            {messages.desktop_assignment_mark_complete}
          </button>
          <button type="button" className="assignment-action" aria-describedby={titleId}
            disabled={saving} onClick={() => void save("archived")}>
            {messages.assignment_ignore}
          </button>
        </>
      )}
      {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </div>
  );
}
