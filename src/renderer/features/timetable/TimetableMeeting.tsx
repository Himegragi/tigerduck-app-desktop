import { ArrowLeftRight, Clock, MessageSquare } from "lucide-react";
import type { CourseChange } from "../../../shared/course-changes";
import { useLocalization } from "../../localization";
import type { MeetingChange } from "./course-changes";

function localizedNote(change: CourseChange | undefined, language: string) {
  return language === "zh" ? change?.note_zh : change?.note_en ?? change?.note_zh;
}

export function TimetableMeeting({ name, room, change, conflict }: {
  name: string;
  room: string;
  change?: MeetingChange;
  conflict: boolean;
}) {
  const { locale, messages } = useLocalization();
  const language = new Intl.Locale(locale).language;
  const assessment = change?.assessment;
  const cancelled = !conflict && change?.cancelled;
  const location = conflict ? undefined : change?.location;
  const changedTime = conflict ? undefined : change?.time;
  const displayedRoom = location?.kind === "online" ? messages.course_change_online : location?.room ?? room;
  const notes = conflict ? [] : [
    localizedNote(assessment, language),
    localizedNote(location?.kind === "online" ? location.change : undefined, language),
    ...(change?.notes.map((note) => localizedNote(note, language)) ?? []),
  ].filter(Boolean);

  return (
    <div className={cancelled ? "timetable-meeting timetable-meeting-cancelled" : "timetable-meeting"}>
      {changedTime && <span className="timetable-change"><Clock aria-hidden="true" />{changedTime}</span>}
      <strong className={assessment ? "timetable-meeting-assessment" : undefined}>{name}</strong>
      {assessment && <span className="timetable-change">{messages.course_change_assessment}</span>}
      {cancelled ? <span>{messages.course_card_cancelled}</span> : displayedRoom && (
        <span className={location ? "timetable-change" : undefined}>
          {location && <ArrowLeftRight aria-hidden="true" />}{displayedRoom}
        </span>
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
