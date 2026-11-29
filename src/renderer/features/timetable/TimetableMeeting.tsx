import { ArrowLeftRight, Clock, MessageSquare } from "lucide-react";
import type { CourseChange } from "../../../shared/course-changes";
import { useLocalization } from "../../localization";
import type { MeetingChange } from "./course-changes";

function localizedNote(change: CourseChange | undefined, language: string) {
  return language === "zh" ? change?.note_zh : change?.note_en ?? change?.note_zh;
}

export function TimetableMeeting({ name, color, room, change, column, onSelect }: {
  name: string;
  color?: string;
  column?: number;
  room?: string;
  change?: MeetingChange;
  onSelect?: () => void;
}) {
  const { locale, messages } = useLocalization();
  const language = new Intl.Locale(locale).language;
  const assessment = change?.assessment;
  const cancelled = change?.cancelled;
  const location = change?.location;
  const changedTime = change?.time;
  const displayedRoom = location?.kind === "online" ? messages.course_change_online : location?.room ?? room;
  const notes = [
    localizedNote(location?.kind === "online" ? location.change : undefined, language),
    ...(change?.notes.map((note) => localizedNote(note, language)) ?? []),
  ].filter(Boolean);

  return (
    <div className="timetable-slot" style={{ gridColumn: column, gridRow: column && 1 }}>
      <button type="button"
        className={cancelled ? "timetable-meeting timetable-meeting-cancelled" : "timetable-meeting"}
        disabled={!onSelect} onClick={onSelect} style={{ borderInlineStartColor: color }}>
        {changedTime && <span className="timetable-change"><Clock aria-hidden="true" />{changedTime}</span>}
        <strong className={assessment ? "timetable-meeting-assessment" : undefined}>{name}</strong>
        {assessment && <span className="timetable-change">{messages.course_change_assessment}</span>}
        {cancelled ? <span>{messages.course_card_cancelled}</span> : displayedRoom && (
          <span className={location ? "timetable-change" : undefined}>
            {location && <ArrowLeftRight aria-hidden="true" />}{displayedRoom}
          </span>
        )}
      </button>
      {notes.length > 0 && (
        <details className="timetable-change-notes">
          <summary><MessageSquare aria-hidden="true" />{messages.course_detail_changes}</summary>
          {[...new Set(notes)].map((note) => <p key={note}>{note}</p>)}
        </details>
      )}
    </div>
  );
}
