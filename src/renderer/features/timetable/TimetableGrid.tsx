import { useEffect, useState } from "react";
import type { CourseChange } from "../../../shared/course-changes";
import type { CourseLanguage, CourseOverride } from "../../../shared/course-overrides";
import { periods, weekdays, type TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";
import { meetingChanges, meetingKey, todayInTaipei, type MeetingChange } from "./course-changes";
import { TimetableMeeting } from "./TimetableMeeting";

const dayLabels = [
  "weekday_mon_short", "weekday_tue_short", "weekday_wed_short", "weekday_thu_short",
  "weekday_fri_short", "weekday_sat_short", "weekday_sun_short",
] as const;

interface TimetableGridProps {
  courses: TimetableCourse[];
  changes?: CourseChange[];
  language: CourseLanguage;
  courseOverride: (courseNo: string) => CourseOverride | undefined;
  onSelect?: (courseNo: string) => void;
}

interface SlotEntry {
  course: TimetableCourse;
  room: string;
}

function positionLanes(slots: Map<string, SlotEntry[]>, visiblePeriods: string[]) {
  const layout = new Map<string, { columns: Map<string, number>; group: { width: number } }>();
  for (const day of weekdays) {
    let previous = new Map<string, number>();
    let group = { width: 0 };
    for (const period of visiblePeriods) {
      const key = `${day}-${period}`;
      const entries = slots.get(key) ?? [];
      const columns = new Map<string, number>();
      const occupied = new Set<number>();
      for (const { course } of entries) {
        const column = previous.get(course.courseNo);
        if (column !== undefined) {
          columns.set(course.courseNo, column);
          occupied.add(column);
        }
      }
      // A continuing course connects these periods into one equal-width lane group.
      if (!columns.size) group = { width: 0 };
      let next = 1;
      for (const { course } of entries) {
        if (columns.has(course.courseNo)) continue;
        while (occupied.has(next)) next++;
        columns.set(course.courseNo, next++);
      }
      group.width = Math.max(group.width, columns.size);
      if (entries.length) layout.set(key, { columns, group });
      previous = columns;
    }
  }
  return layout;
}

export function TimetableGrid({ courses, changes = [], language, courseOverride, onSelect }: TimetableGridProps) {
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
  const slots = new Map<string, SlotEntry[]>();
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

  const changesByMeeting = meetingChanges(courses, changes, today,
    (day, period) => (slots.get(`${day}-${period}`)?.length ?? 0) > 1);
  const knownPeriods = Object.keys(periods);
  const lastKnownPeriod = knownPeriods.findLastIndex((period) => occupiedPeriods.has(period));
  const visiblePeriods = [
    ...knownPeriods.slice(0, lastKnownPeriod + 1),
    ...[...occupiedPeriods].filter((period) => !Object.hasOwn(periods, period)),
  ];
  const unscheduledCourses = courses.filter((course) => !course.meetings.length);
  const lanes = positionLanes(slots, visiblePeriods);

  function courseTile(course: TimetableCourse, room?: string, change?: MeetingChange, column?: number) {
    const override = courseOverride(course.courseNo);
    return (
      <TimetableMeeting
        key={course.courseNo}
        column={column}
        name={override?.names[language]?.value ?? course.schoolName}
        color={override?.color?.value ?? undefined}
        room={room}
        change={change}
        onSelect={onSelect && (() => onSelect(course.courseNo))}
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
                    {weekdays.map((day) => {
                      const key = `${day}-${period}`;
                      const lane = lanes.get(key);
                      return (
                        <td key={day}>
                          {lane && <div className="timetable-lanes"
                            style={{ gridTemplateColumns: `repeat(${lane.group.width}, minmax(0, 1fr))` }}>
                            {slots.get(key)?.map(({ course, room }) => courseTile(
                              course, room, changesByMeeting.get(meetingKey(course.courseNo, day, period)),
                              lane.columns.get(course.courseNo),
                            ))}
                          </div>}
                        </td>
                      );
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
