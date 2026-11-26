import { useEffect, useRef, useState, type FormEvent } from "react";
import { courseDisplayNameLimit, type CourseOverrideEdit } from "../../../shared/course-overrides";
import type { TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";

interface CourseOverrideDialogProps {
  course: TimetableCourse;
  name: string | null;
  color: string | null;
  onClose: () => void;
  onSave: (edit: CourseOverrideEdit) => Promise<void>;
}

export function CourseOverrideDialog({ course, name, color, onClose, onSave }: CourseOverrideDialogProps) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draftName, setDraftName] = useState(name ?? "");
  const [draftColor, setDraftColor] = useState(color);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const selectedName = draftName.trim() || null;
  const nameChanged = selectedName !== name;
  const colorChanged = draftColor !== color;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (!nameChanged && !colorChanged)) return;
    setPending(true);
    setFailed(false);
    try {
      await onSave({
        ...(nameChanged && { name: selectedName }),
        ...(colorChanged && { color: draftColor }),
      });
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
      <h2 id="course-override-title">{messages.desktop_course_customize}</h2>
      <p>{messages.desktop_course_original_name.replace("{name}", () => course.schoolName)}</p>
      <form onSubmit={submit}>
        <fieldset disabled={pending}>
          <label htmlFor="course-display-name">{messages.desktop_course_display_name}</label>
          <div className="course-override-field">
            <input id="course-display-name" value={draftName} placeholder={course.schoolName}
              maxLength={courseDisplayNameLimit} onChange={(event) => setDraftName(event.target.value)} />
            <button type="button" disabled={!draftName} onClick={() => setDraftName("")}>
              {messages.desktop_course_restore_name}
            </button>
          </div>
          <label htmlFor="course-color">{messages.course_color_picker_custom_label}</label>
          <div className="course-override-field">
            <input id="course-color" type="color" value={draftColor ?? "#174b91"}
              onChange={(event) => setDraftColor(event.target.value)} />
            <button type="button" disabled={draftColor === null} onClick={() => setDraftColor(null)}>
              {messages.desktop_course_restore_color}
            </button>
          </div>
          {failed && <p role="alert">{messages.desktop_course_overrides_save_failed}</p>}
          <div className="course-override-actions">
            <button type="button" onClick={onClose}>{messages.action_cancel}</button>
            <button type="submit" disabled={!nameChanged && !colorChanged}>{messages.action_save}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
