import { useClassroomDisplay } from "./classroom-display";
import { ArrowLeftRight, BookOpen, Clock, MessageSquare } from "lucide-react";
import { useState } from "react";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import type { CourseChange } from "../../../shared/course-changes";
import { useLocalization } from "../../localization";
import type { MeetingChange } from "./course-changes";

function localizedNote(change: CourseChange | undefined, language: string) {
  return language === "zh" ? change?.note_zh : change?.note_en ?? change?.note_zh;
}

export function TimetableMeeting({ name, instructor, colorOnly, color, room, showRooms, outlined, change, onSelect, onEdit, ignored, onIgnore }: {
  ignored?: boolean;
  onIgnore?: () => void;
  name: string;
  instructor?: string;
  color: string;
  colorOnly?: boolean;
  room?: string;
  showRooms: boolean;
  outlined: boolean;
  change?: MeetingChange;
  onSelect: () => void;
  onEdit?: (mode: "rename" | "color" | "delete") => void;
}) {
  const { locale, messages } = useLocalization();
  const [menu, setMenu] = useState<ContextMenuPosition>();
  const language = new Intl.Locale(locale).language;
  const displayRoom = useClassroomDisplay();
  const assessment = change?.assessment;
  const cancelled = change?.cancelled;
  const location = change?.location;
  const changedTime = change?.time;
  const displayedRoom = location?.kind === "online" ? messages.course_change_online : displayRoom(location?.room ?? room ?? "");
  const notes = [
    localizedNote(location?.kind === "online" ? location.change : undefined, language),
    ...(change?.notes.map((note) => localizedNote(note, language)) ?? []),
  ].filter(Boolean);

  return (
    <div className="timetable-slot">
      <button type="button"
        className={cancelled ? "timetable-meeting timetable-meeting-cancelled" : "timetable-meeting"}
        onClick={onSelect} style={{ borderColor: color, borderWidth: outlined ? 2 : undefined, backgroundColor: color + "66" }}
        onContextMenu={(event) => {
          if (!onEdit) return;
          event.preventDefault();
          setMenu(contextMenuPosition(event));
        }}>
        {changedTime && <span className="timetable-change"><Clock aria-hidden="true" />{changedTime}</span>}
        <strong className={assessment ? "timetable-meeting-assessment" : undefined}>{name}</strong>
        {assessment && <span className="visually-hidden">{messages.course_change_assessment}</span>}
        {instructor && <span className="timetable-instructor">{instructor}</span>}
        {cancelled ? <span>{messages.course_card_cancelled}</span> : showRooms && displayedRoom && (
          <span className={location && "timetable-change"} data-changed-room={location?.kind === "room" || undefined}>
            {location && <ArrowLeftRight aria-hidden="true" />}{displayedRoom}
          </span>
        )}
        {ignored && <span className="timetable-ignored" role="img" aria-label={messages.a11y_class_table_cell_assignments_ignored}>
          <BookOpen size={11} aria-hidden="true" />
        </span>}
      </button>
      {menu && onEdit && (
        <ContextMenu position={menu} label={name} onClose={() => setMenu(undefined)}
          entries={[
            ...(!colorOnly ? [{ label: messages.class_table_rename_title, onSelect: () => onEdit("rename") }] : []),
            { label: messages.course_color_picker_title, onSelect: () => onEdit("color") },
            ...(onIgnore ? [{ label: ignored ? messages.class_table_ignore_assignments_undo : messages.class_table_ignore_assignments,
              onSelect: onIgnore }] : []),
            ...(!colorOnly ? [{ label: messages.class_table_delete, onSelect: () => onEdit("delete") }] : []),
          ]} />
      )}
      {notes.length > 0 && (
        <details className="timetable-change-notes">
          <summary><MessageSquare aria-hidden="true" />{messages.course_detail_changes}</summary>
          {[...new Set(notes)].map((note) => <p key={note}>{note}</p>)}
        </details>
      )}
    </div>
  );
}
