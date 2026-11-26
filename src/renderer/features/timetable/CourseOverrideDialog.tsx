import { useEffect, useRef, useState, type FormEvent } from "react";
import { courseDisplayNameLimit } from "../../../shared/course-overrides";
import type { TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";

interface CourseOverrideDialogProps {
  course: TimetableCourse;
  name?: string | null;
  onClose: () => void;
  onSave: (name: string | null) => Promise<void>;
}

export function CourseOverrideDialog({ course, name, onClose, onSave }: CourseOverrideDialogProps) {
  const messages = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draftName, setDraftName] = useState(name ?? "");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      await onSave(draftName.trim() || null);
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
          {failed && <p role="alert">{messages.desktop_course_overrides_save_failed}</p>}
          <div className="course-override-actions">
            <button type="button" onClick={onClose}>{messages.action_cancel}</button>
            <button type="submit">{messages.action_save}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
