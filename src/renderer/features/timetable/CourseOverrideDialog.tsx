import { useEffect, useRef, useState } from "react";
import { courseDisplayNameLimit, type CourseOverrideEdit } from "../../../shared/course-overrides";
import type { TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";

interface CourseOverrideDialogProps {
  course: TimetableCourse;
  colorOnly?: boolean;
  name: string | null;
  color: string | null;
  onClose: () => void;
  onSave: (edit: CourseOverrideEdit) => Promise<void>;
}

export function CourseOverrideDialog({ course, colorOnly, name, color, onClose, onSave }: CourseOverrideDialogProps) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draftName, setDraftName] = useState(name ?? course.schoolName);
  const [draftColor, setDraftColor] = useState(color);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const selectedName = draftName.trim() === course.schoolName ? null : draftName.trim() || null;
  const nameChanged = !colorOnly && selectedName !== name;
  const colorChanged = draftColor !== color;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function save(edit: CourseOverrideEdit) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      await onSave(edit);
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <dialog ref={dialog} className="course-override-dialog" aria-labelledby="course-override-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}>
      <h2 id="course-override-title">{colorOnly ? messages.course_color_picker_title : messages.class_table_rename_title}</h2>
      <p>{messages.class_table_rename_default_label.replace("%1$s", () => course.schoolName)}</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (colorOnly) void save({ color: draftColor });
        else if (nameChanged) void save({ name: selectedName });
        else onClose();
      }}>
        <fieldset disabled={pending}>
          {!colorOnly && <>
            <label htmlFor="course-display-name">{messages.class_table_course_name}</label>
            <div className="course-override-field">
              <input id="course-display-name" value={draftName} placeholder={course.schoolName}
                maxLength={courseDisplayNameLimit} onChange={(event) => setDraftName(event.target.value)} />
              {name !== null && <button type="button" onClick={() => void save({ name: null })}>
                {messages.class_table_rename_revert}
              </button>}
            </div>
          </>}
          {colorOnly && <>
            <label id="course-color-label" htmlFor="course-color">{messages.course_color_picker_custom_label}</label>
            <div className="course-override-field">
              <input id="course-color" type="color" value={draftColor ?? "#174b91"}
                onChange={(event) => setDraftColor(event.target.value)} />
              <button type="button" aria-describedby="course-color-label" disabled={draftColor === null} onClick={() => setDraftColor(null)}>
                {messages.action_reset}
              </button>
            </div>
          </>}
          {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
          <div className="course-override-actions">
            <button type="button" onClick={onClose}>{messages.action_cancel}</button>
            <button type="submit" disabled={colorOnly && !colorChanged}>{colorOnly ? messages.action_save : messages.action_confirm}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
