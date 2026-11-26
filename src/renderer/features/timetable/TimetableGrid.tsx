import type { CourseChange } from "../../../shared/course-changes";
import { periods, weekdays, type TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";
import { meetingChanges, meetingKey } from "./course-changes";

const dayLabels = [
  "weekday_mon_short", "weekday_tue_short", "weekday_wed_short", "weekday_thu_short",
  "weekday_fri_short", "weekday_sat_short", "weekday_sun_short",
] as const;

export function TimetableGrid({ courses, changes = [] }: { courses: TimetableCourse[]; changes?: CourseChange[] }) {
  const messages = useMessages();
  const cancelledMeetings = meetingChanges(courses, changes, new Date());
  const slots = new Map<string, { course: TimetableCourse; room: string }[]>();
  const occupiedPeriods = new Set<string>();
  for (const course of courses) {
    for (const { weekday, period, room } of course.meetings) {
      occupiedPeriods.add(period);
      const key = `${weekday}-${period}`;
      const entries = slots.get(key) ?? [];
      entries.push({ course, room });
      slots.set(key, entries);
    }
  }
  if (!courses.length) return <p className="timetable-message">{messages.desktop_class_table_empty_title}</p>;

  const knownPeriods = Object.keys(periods);
  const lastKnownPeriod = knownPeriods.findLastIndex((period) => occupiedPeriods.has(period));
  const visiblePeriods = [
    ...knownPeriods.slice(0, lastKnownPeriod + 1),
    ...[...occupiedPeriods].filter((period) => !Object.hasOwn(periods, period)),
  ];
  const unscheduledCourses = courses.filter((course) => !course.meetings.length);

  return (
    <>
      {visiblePeriods.length > 0 && (
        <div className="timetable-scroll">
          <table className="timetable-grid" aria-label={messages.feature_class_table}>
            <thead>
              <tr>
                <th scope="col">{messages.course_detail_time_label}</th>
                {dayLabels.map((key) => <th key={key} scope="col">{messages[key]}</th>)}
              </tr>
            </thead>
            <tbody>
              {visiblePeriods.map((period) => {
                const times = Object.hasOwn(periods, period) ? periods[period as keyof typeof periods] : undefined;
                return (
                  <tr key={period}>
                    <th scope="row">
                      <span>{period}</span>
                      {times && <small><time>{times[0]}</time><time>{times[1]}</time></small>}
                    </th>
                    {weekdays.map((day) => (
                      <td key={day}>
                        {slots.get(`${day}-${period}`)?.map(({ course, room }, _, entries) => {
                          const cancelled = entries.length === 1 &&
                            cancelledMeetings.has(meetingKey(course.courseNo, day, period));
                          return (
                            <div className={cancelled ? "timetable-meeting timetable-meeting-cancelled" : "timetable-meeting"} key={course.courseNo}>
                              <strong>{course.schoolName}</strong>
                              {cancelled ? <span>{messages.course_card_cancelled}</span> : room && <span>{room}</span>}
                            </div>
                          );
                        })}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unscheduledCourses.length > 0 && (
        <ul className="timetable-unscheduled">
          {unscheduledCourses.map((course) => <li key={course.courseNo}>{course.schoolName}</li>)}
        </ul>
      )}
    </>
  );
}
