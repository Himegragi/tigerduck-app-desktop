import { useEffect, useState } from "react";
import type { CourseChange } from "../../../shared/course-changes";
import type { CourseLanguage, CourseOverride } from "../../../shared/course-overrides";
import { periods, weekdays, type TimetableCourse, type Weekday } from "../../../shared/timetable";
import { useMessages } from "../../localization";
import { meetingChanges, meetingKey, todayInTaipei, type MeetingChange } from "./course-changes";
import { TimetableMeeting } from "./TimetableMeeting";

const dayLabels = {
  M: "weekday_mon_short", T: "weekday_tue_short", W: "weekday_wed_short", R: "weekday_thu_short",
  F: "weekday_fri_short", S: "weekday_sat_short", U: "weekday_sun_short",
} as const;

interface TimetableGridProps {
  courses: TimetableCourse[];
  changes?: CourseChange[];
  language: CourseLanguage;
  courseOverride: (courseNo: string) => CourseOverride | undefined;
  onSelect: (courseNo: string) => void;
  onEdit?: (courseNo: string) => void;
}

export function TimetableGrid({ courses, changes = [], language, courseOverride, onSelect, onEdit }: TimetableGridProps) {
  const messages = useMessages();
  const [today, setToday] = useState(todayInTaipei);
  const hasChanges = changes.length > 0;
  useEffect(() => {
    if (!hasChanges) return;
    const update = () => setToday(todayInTaipei());
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, [hasChanges]);
  const slots = new Map<string, { course: TimetableCourse; room: string }[]>();
  const occupiedDays = new Set<Weekday>();
  const occupiedPeriods = new Set<string>();
  for (const course of courses) {
    for (const { weekday, period, room } of course.meetings) {
      occupiedDays.add(weekday);
      occupiedPeriods.add(period);
      const key = `${weekday}-${period}`;
      const entries = slots.get(key) ?? [];
      entries.push({ course, room });
      slots.set(key, entries);
    }
  }
  if (!courses.length) return <p className="timetable-message">{messages.desktop_class_table_empty_title}</p>;

  const changesByMeeting = meetingChanges(courses, changes, today,
    (day, period) => (slots.get(`${day}-${period}`)?.length ?? 0) > 1);
  const visibleDays = weekdays.filter((day) => (day !== "S" && day !== "U") || occupiedDays.has(day));
  const knownPeriods = Object.keys(periods);
  const spans = new Map<string, number>();
  for (const day of visibleDays) {
    let start = "";
    let previous: TimetableCourse | undefined;
    for (const period of knownPeriods) {
      const key = `${day}-${period}`;
      const entries = slots.get(key);
      const course = entries?.length === 1 ? entries[0].course : undefined;
      if (course && course === previous) {
        spans.set(start, (spans.get(start) ?? 1) + 1);
        spans.set(key, 0);
      } else {
        start = key;
      }
      previous = course;
    }
  }
  const lastKnownPeriod = knownPeriods.findLastIndex((period) => occupiedPeriods.has(period));
  const visiblePeriods = [
    ...knownPeriods.slice(0, lastKnownPeriod + 1),
    ...[...occupiedPeriods].filter((period) => !Object.hasOwn(periods, period)),
  ];
  const unscheduledCourses = courses.filter((course) => !course.meetings.length);

  function courseTile(course: TimetableCourse, room?: string, change?: MeetingChange) {
    const override = courseOverride(course.courseNo);
    return (
      <TimetableMeeting
        key={course.courseNo}
        name={override?.names[language]?.value ?? course.schoolName}
        color={override?.color?.value ?? undefined}
        room={room}
        change={change}
        onSelect={() => onSelect(course.courseNo)}
        onEdit={onEdit && (() => onEdit(course.courseNo))}
      />
    );
  }

  return (
    <>
      {visiblePeriods.length > 0 && (
        <div className="timetable-scroll">
          <table className="timetable-grid" aria-label={messages.feature_class_table}>
            <thead>
              <tr>
                <th scope="col">{messages.course_detail_time_label}</th>
                {visibleDays.map((day) => <th key={day} scope="col">{messages[dayLabels[day]]}</th>)}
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
                    {visibleDays.map((day) => {
                      const key = `${day}-${period}`;
                      const span = spans.get(key);
                      return span === 0 ? null : <td key={day} rowSpan={span}>
                        {slots.get(key)?.map(({ course, room }) => courseTile(
                          course, room, changesByMeeting.get(meetingKey(course.courseNo, day, period)),
                        ))}
                      </td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {unscheduledCourses.length > 0 && (
        <ul className="timetable-unscheduled">
          {unscheduledCourses.map((course) => <li key={course.courseNo}>{courseTile(course)}</li>)}
        </ul>
      )}
    </>
  );
}
