import type { CourseChange } from "../../../shared/course-changes";
import { periods, weekdays, type TimetableCourse, type Weekday } from "../../../shared/timetable";

const taipeiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
});

const periodOrder = Object.keys(periods);

function upcomingDays(now: Date) {
  const day = new Date(taipeiDate.format(now));
  const dates = new Map<Weekday, string>();
  for (let ahead = 0; ahead < 7; ahead++) {
    dates.set(weekdays[(day.getUTCDay() + 6) % 7], day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return dates;
}

function blocks(course: TimetableCourse, day: Weekday) {
  const scheduled = new Set(course.meetings.filter(({ weekday }) => weekday === day).map(({ period }) => period));
  const runs: string[][] = [];
  let current: string[] | undefined;
  for (const period of periodOrder) {
    if (!scheduled.has(period)) {
      current = undefined;
      continue;
    }
    if (!current) {
      current = [];
      runs.push(current);
    }
    current.push(period);
  }
  return runs;
}

function covers(change: CourseChange, period: string) {
  return change.periods == null || change.periods.includes(period);
}

export function meetingKey(courseNo: string, day: Weekday, period: string) {
  return `${courseNo}/${day}/${period}`;
}

export function meetingChanges(courses: TimetableCourse[], changes: CourseChange[], now: Date) {
  const cancelled = new Set<string>();
  if (!changes.length) return cancelled;
  for (const [day, date] of upcomingDays(now)) {
    for (const course of courses) {
      const cancellations = changes.filter((change) => change.course_no === course.courseNo &&
        change.kind === "cancelled" && change.class_days?.includes(date));
      if (!cancellations.length) continue;
      for (const block of blocks(course, day)) {
        if (block.every((period) => cancellations.some((change) => covers(change, period)))) {
          for (const period of block) cancelled.add(meetingKey(course.courseNo, day, period));
        }
      }
    }
  }
  return cancelled;
}
