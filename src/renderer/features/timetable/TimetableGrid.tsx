import { useEffect, useState } from "react";
import type { CourseChange } from "../../../shared/course-changes";
import type { CourseLanguage, CourseOverride } from "../../../shared/course-overrides";
import { periods, weekdays, type TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";
import { meetingChanges, meetingKey, todayInTaipei, type MeetingChange } from "./course-changes";
import { weekdayLanes } from "./timetable-lanes";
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
  const counts = new Map<string, number>();
  const occupiedPeriods = new Set<string>();
  for (const course of courses) {
    for (const { weekday, period } of course.meetings) {
      occupiedPeriods.add(period);
      const key = `${weekday}-${period}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  if (!courses.length) return <p className="timetable-message">{messages.desktop_class_table_empty_title}</p>;

  const changesByMeeting = meetingChanges(courses, changes, today,
    (day, period) => (counts.get(`${day}-${period}`) ?? 0) > 1);
  const knownPeriods = Object.keys(periods);
  const lastKnownPeriod = knownPeriods.findLastIndex((period) => occupiedPeriods.has(period));
  const visiblePeriods = [
    ...knownPeriods.slice(0, lastKnownPeriod + 1),
    ...[...occupiedPeriods].filter((period) => !Object.hasOwn(periods, period)),
  ];
  const unscheduledCourses = courses.filter((course) => !course.meetings.length);

  const layout = weekdays.map((day) => weekdayLanes(courses, day, visiblePeriods));
  const maxLanes = Math.max(1, ...layout.flatMap((day) => day.widths));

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
          <table className="timetable-grid" aria-label={messages.feature_class_table}
            style={maxLanes > 1 ? { minWidth: `calc(64px + ${layout.length * maxLanes * 3}rem)` } : undefined}>
            <colgroup><col style={{ width: 64 }} /></colgroup>
            {layout.map(({ boundaries }, day) => <colgroup key={day}>
              {boundaries.slice(1).map((end, i) => <col key={end}
                style={{ width: `calc((100% - 64px) * ${(end - boundaries[i]) / layout.length})` }} />)}
            </colgroup>)}
            <thead>
              <tr>
                <th scope="col">{messages.course_detail_time_label}</th>
                {dayLabels.map((key, index) => <th key={key} scope="colgroup"
                  colSpan={layout[index].boundaries.length - 1}>{messages[key]}</th>)}
              </tr>
            </thead>
            <tbody>
              {visiblePeriods.map((period, row) => {
                const times = Object.hasOwn(periods, period) ? periods[period as keyof typeof periods] : undefined;
                return (
                  <tr key={period}>
                    <th scope="row">
                      <span>{period}</span>
                      {times && <small><time>{times[0]}</time><time>{times[1]}</time></small>}
                    </th>
                    {layout.map(({ rows, widths, boundaries }, dayIndex) => {
                      const width = widths[row];
                      const day = weekdays[dayIndex];
                      return Array.from({ length: width }, (_, lane) => {
                        const block = rows[row][lane];
                        if (block && block.start !== row) return null;
                        const colSpan = boundaries.indexOf((lane + 1) / width) - boundaries.indexOf(lane / width);
                        return <td key={`${day}-${lane}`} colSpan={colSpan} rowSpan={block && block.end - row}>
                          {block && courseTile(block.course, block.room,
                            changesByMeeting.get(meetingKey(block.course.courseNo, day, period)))}
                        </td>;
                      });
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
