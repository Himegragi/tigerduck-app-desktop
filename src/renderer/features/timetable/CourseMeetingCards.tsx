import { useClassroomDisplay } from "./classroom-display";
import { periods, type TimetableCourse } from "../../../shared/timetable";
import type { CourseChange } from "../../../shared/course-changes";
import { useLocalization } from "../../localization";
import { detailMeetingChanges, todayInTaipei } from "./course-changes";
import type { SelectedMeeting } from "./TimetableGrid";

export function CourseMeetingCards({ course, meeting, changes = [] }: {
  course: TimetableCourse; meeting?: SelectedMeeting; changes?: CourseChange[];
}) {
  const { locale, messages } = useLocalization();
  const { selected, meetings } = detailMeetingChanges(course, changes, todayInTaipei(), meeting);
  const displayRoom = useClassroomDisplay();
  const rooms = course.meetings.filter(({ weekday, period }) =>
    weekday === meeting?.day && meeting.periods.includes(period)).map(({ room }) => room).filter(Boolean);
  const first = periods[meeting?.periods[0] as keyof typeof periods];
  const last = periods[meeting?.periods.at(-1) as keyof typeof periods];
  const time = first && last ? `${first[0]}–${last[1]}` : meeting?.periods.join(", ");
  const location = selected?.location;
  const room = location?.kind === "online" ? messages.course_change_online : location?.room ? displayRoom(location.room) : [...new Set(rooms.map(displayRoom))].join(" / ");
  const shownTime = selected?.cancelled ? messages.course_card_cancelled : selected?.timeRange ?? time;
  const dateLabel = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", weekday: "short", timeZone: "UTC" });
  const note = (change: CourseChange) => locale.startsWith("zh") ? change.note_zh : change.note_en || change.note_zh;
  const summaries = meetings.flatMap(({ date, entries }) => {
    const parts = entries.flatMap(({ change, onCards }) => [
      !onCards && change.cancelled && messages.course_card_cancelled,
      !onCards && change.location?.kind === "room" && displayRoom(change.location.room),
      !onCards && change.timeRange,
      change.location?.kind === "online" && messages.course_change_online,
      change.location?.kind === "online" && note(change.location.change),
      ...change.notes.flatMap(entry => entry.kind === "assessment" ? [messages.course_change_assessment, note(entry)] : [note(entry)]),
    ]).filter(Boolean);
    return parts.length ? [{ date, text: [...new Set(parts)].join(" · ") }] : [];
  }).slice(0, 8);
  return <>
    <div className="course-meeting-cards">
      {[{ label: messages.course_detail_location_label, value: room, changed: !!location },
        { label: messages.course_detail_time_label, value: shownTime, changed: selected?.cancelled || !!selected?.timeRange }]
        .map(({ label, value, changed }) =>
          <div role="group" aria-label={label} key={label}><small>{label}</small>
            <strong className={changed ? "course-meeting-changed" : undefined}>{value || "—"}</strong>
          </div>)}
    </div>
    {summaries.length > 0 && <section><h3>{messages.course_detail_changes}</h3>
      {summaries.map(({ date, text }) => <p key={date}><time dateTime={date}>{dateLabel.format(new Date(date))}</time> · <span>{text}</span></p>)}
    </section>}
  </>;
}
