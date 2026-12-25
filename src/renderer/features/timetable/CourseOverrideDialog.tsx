import { useEffect, useRef, useState } from "react";
import { courseDisplayNameLimit, type CourseOverrideEdit } from "../../../shared/course-overrides";
import { coursePalette } from "../../../shared/course-palette";
import type { TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";

interface CourseOverrideDialogProps {
  course: TimetableCourse;
  colorOnly?: boolean;
  assignedColor: string;
  name: string | null;
  color: string | null;
  onClose: () => void;
  onSave: (edit: CourseOverrideEdit) => Promise<void>;
}

export function CourseOverrideDialog({ course, colorOnly, assignedColor, name, color, onClose, onSave }: CourseOverrideDialogProps) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draftName, setDraftName] = useState(name ?? course.schoolName);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const selectedName = draftName.trim() === course.schoolName ? null : draftName.trim() || null;
  const nameChanged = !colorOnly && selectedName !== name;
  const currentColor = (color ?? assignedColor).toLowerCase();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function save(edit: CourseOverrideEdit, closeAfterSave = true) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      await onSave(edit);
      if (closeAfterSave) onClose();
      else setPending(false);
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
      {colorOnly ? (
        <div className="course-color-header">
          <span aria-hidden="true" style={{ backgroundColor: currentColor }} />
          <div><strong>{name ?? course.schoolName}</strong><br />{course.courseNo}</div>
        </div>
      ) : <p>{messages.class_table_rename_default_label.replace("%1$s", () => course.schoolName)}</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (colorOnly) return;
        if (nameChanged) void save({ name: selectedName });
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
            <div className="course-palette">
              {coursePalette.map((hex, index) => (
                <button key={hex} type="button" style={{ backgroundColor: hex }}
                  aria-label={messages.a11y_course_color_swatch.replace("%1$lld", String(index + 1))}
                  aria-pressed={hex === currentColor} onClick={() => void save({ color: hex })}>
                  {hex === currentColor && "\u2713"}
                </button>
              ))}
            </div>
            <label id="course-color-label" htmlFor="course-color">{messages.course_color_picker_custom_label}</label>
            <div className="course-override-field">
              <input id="course-color" type="color" ref={(input) => {
                  if (!input) return;
                  input.value = currentColor;
                  // The native change event commits the picker selection once the drag ends.
                  input.onchange = () => {
                    if (input.value !== currentColor) void save({ color: input.value }, false);
                  };
                }} />
              <code>{currentColor.toUpperCase()}</code>
              {!coursePalette.includes(currentColor) && <small>{messages.course_color_picker_custom_badge}</small>}
              <button type="button" aria-describedby="course-color-label" disabled={color === null} onClick={() => void save({ color: null })}>
                {messages.action_reset}
              </button>
            </div>
          </>}
          {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
          <div className="course-override-actions">
            <button type="button" onClick={onClose}>{colorOnly ? messages.action_close : messages.action_cancel}</button>
            {!colorOnly && <button type="submit">{messages.action_confirm}</button>}
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
