import { useCourseDisplayName } from "./course-display-name";
import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import type { CourseChange } from "../../../shared/course-changes";
import type { CourseLanguage, CourseOverride } from "../../../shared/course-overrides";
import { periods, weekdays, type TimetableCourse, type Weekday } from "../../../shared/timetable";
import { desktopShortcut, useMessages } from "../../localization";
import { useDeviceSettings } from "../../device-settings";
import { meetingChanges, meetingKey, todayInTaipei, type MeetingChange } from "./course-changes";
import { weekdayLanes } from "./timetable-lanes";
import { TimetableMeeting } from "./TimetableMeeting";

export const dayLabels = {
  M: "weekday_mon_short", T: "weekday_tue_short", W: "weekday_wed_short", R: "weekday_thu_short",
  F: "weekday_fri_short", S: "weekday_sat_short", U: "weekday_sun_short",
} as const;

const defaultPeriods = new Set(["1", "2", "3", "4", "6", "7", "8", "9", "10"]);

export interface SelectedMeeting {
  day: Weekday;
  periods: string[];
}

interface TimetableGridProps {
  courses: TimetableCourse[];
  colors: Record<string, string>;
  colorOnly?: boolean;
  onIgnore?: (courseNo: string, ignore: boolean) => void;
  changes?: CourseChange[];
  language: CourseLanguage;
  courseOverride: (courseNo: string) => CourseOverride | undefined;
  onSelect: (courseNo: string, meeting?: SelectedMeeting) => void;
  onEdit?: (courseNo: string, mode: "rename" | "color" | "delete") => void;
}

export function TimetableGrid({ courses, colors, colorOnly, changes = [], language, courseOverride, onSelect, onEdit, onIgnore }: TimetableGridProps) {
  const displayName = useCourseDisplayName(language);
  const messages = useMessages();
  const settings = useDeviceSettings();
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
  const occupiedDays = new Set<Weekday>();
  const occupiedPeriods = new Set<string>();
  for (const course of courses) {
    for (const { weekday, period } of course.meetings) {
      occupiedDays.add(weekday);
      occupiedPeriods.add(period);
      const key = `${weekday}-${period}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  if (!courses.length) return (
    <div className="timetable-placeholder">
      <CalendarDays aria-hidden="true" />
      <strong>{messages.desktop_class_table_empty_title}</strong>
      <span>{desktopShortcut(messages.desktop_class_table_empty_hint)}</span>
    </div>
  );

  const changesByMeeting = meetingChanges(courses, changes, today,
    (day, period) => (counts.get(`${day}-${period}`) ?? 0) > 1);
  const knownPeriods = Object.keys(periods);
  const visiblePeriods = [
    ...knownPeriods.filter((period) => settings?.alwaysShowAllPeriods || defaultPeriods.has(period) || occupiedPeriods.has(period)),
    ...[...occupiedPeriods].filter((period) => !Object.hasOwn(periods, period)),
  ];
  const unscheduledCourses = courses.filter((course) => !course.meetings.length);

  const visibleDays = weekdays.filter((day) => (day !== "S" && day !== "U") || occupiedDays.has(day));
  const layout = visibleDays.map((day) => weekdayLanes(courses, day, visiblePeriods));
  const maxLanes = Math.max(1, ...layout.flatMap((day) => day.widths));

  function courseTile(course: TimetableCourse, room?: string, change?: MeetingChange, meeting?: SelectedMeeting) {
    const override = courseOverride(course.courseNo);
    return (
      <TimetableMeeting
        key={course.courseNo}
        colorOnly={colorOnly}
        ignored={override?.ignoreAssignments}
        onIgnore={onIgnore && (() => onIgnore(course.courseNo, !override?.ignoreAssignments))}
        name={displayName(course.schoolName, override)}
        instructor={course.instructor}
        color={override?.color?.value ?? colors[course.courseNo]}
        outlined={Boolean(settings?.outlineRequiredCourses && course.enrollment?.requireOption.toUpperCase() === "R")}
        showRooms={settings?.showClassroomInClassTable ?? true}
        room={room}
        change={change}
        onSelect={() => onSelect(course.courseNo, meeting)}
        onEdit={onEdit && ((mode) => onEdit(course.courseNo, mode))}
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
                {visibleDays.map((day, index) => <th key={day} scope="colgroup"
                  colSpan={layout[index].boundaries.length - 1}>{messages[dayLabels[day]]}</th>)}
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
                      const day = visibleDays[dayIndex];
                      return Array.from({ length: width }, (_, lane) => {
                        const block = rows[row][lane];
                        if (block && block.start !== row) return null;
                        const colSpan = boundaries.indexOf((lane + 1) / width) - boundaries.indexOf(lane / width);
                        return <td key={`${day}-${lane}`} colSpan={colSpan} rowSpan={block && block.end - row}>
                          {block && courseTile(block.course, block.room,
                            changesByMeeting.get(meetingKey(block.course.courseNo, day, period)),
                            { day, periods: visiblePeriods.slice(block.start, block.end) })}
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
