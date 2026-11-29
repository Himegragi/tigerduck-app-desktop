import type { CourseChange } from "../../../shared/course-changes";
import { periods, weekdays, type TimetableCourse, type Weekday } from "../../../shared/timetable";

const taipeiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
});

const periodOrder = Object.keys(periods);

export function todayInTaipei() {
  return taipeiDate.format(new Date());
}

function upcomingDays(today: string) {
  const day = new Date(today);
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

export interface MeetingChange {
  cancelled: boolean;
  assessment?: boolean;
  location?: { kind: "room"; room: string } | { kind: "online"; change: CourseChange };
  time?: string;
  timeRange?: string;
  notes: CourseChange[];
}

function periodTimes(period: string) {
  return periods[period as keyof typeof periods];
}

function changedTime(block: string[], changes: CourseChange[]) {
  const [originalStart] = periodTimes(block[0]);
  const [, originalEnd] = periodTimes(block[block.length - 1]);
  const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const start = changes.find((change) => change.kind === "start" && change.start)?.start;
  const end = changes.find((change) => change.kind === "end" && change.end)?.end;
  const newStart = start && validTime.test(start) ? start : originalStart;
  const newEnd = end && validTime.test(end) ? end : originalEnd;
  if (newEnd <= newStart || (newStart === originalStart && newEnd === originalEnd)) return {};
  const timeRange = `${newStart}–${newEnd}`;
  const time = newStart === originalStart ? `–${newEnd}` : newEnd === originalEnd ? newStart : timeRange;
  return { time, timeRange };
}

function resolveBlock(block: string[], dayChanges: CourseChange[], conflict: boolean): MeetingChange {
  const applicable = dayChanges.filter((change) => block.some((period) => covers(change, period)));
  const held = block.filter((period) => !applicable.some((change) =>
    change.kind === "cancelled" && covers(change, period)));
  const assessment = applicable.find((change) => change.kind === "assessment" && change.note_zh &&
    held.some((period) => covers(change, period)));
  // Overlapping course blocks retain the weekly layout, with only the assessment mark.
  if (conflict) return { cancelled: false, assessment: Boolean(assessment), notes: [] };

  const notes = applicable.filter((change) => change.kind === "note" && change.note_zh);
  if (!held.length) return { cancelled: true, notes };
  if (assessment) notes.unshift(assessment);

  const locationChange = applicable.find((change) => (change.kind === "room" && change.room) ||
    (change.kind === "online" && held.some((period) => covers(change, period))));
  const location = locationChange?.kind === "online"
    ? { kind: "online" as const, change: locationChange }
    : locationChange?.room ? { kind: "room" as const, room: locationChange.room } : undefined;
  return { cancelled: false, assessment: Boolean(assessment), location, ...changedTime(block, applicable), notes };
}

export function meetingChanges(
  courses: TimetableCourse[],
  changes: CourseChange[],
  today: string,
  hasConflict: (day: Weekday, period: string) => boolean,
) {
  const result = new Map<string, MeetingChange>();
  if (!changes.length) return result;
  const newestFirst = changes.toSorted((a, b) => b.id - a.id);
  for (const [day, date] of upcomingDays(today)) {
    for (const course of courses) {
      const dayChanges = newestFirst.filter((change) => change.course_no === course.courseNo &&
        change.class_days?.includes(date));
      if (!dayChanges.length) continue;
      for (const block of blocks(course, day)) {
        const change = resolveBlock(block, dayChanges, block.some((period) => hasConflict(day, period)));
        for (const period of block) result.set(meetingKey(course.courseNo, day, period), change);
      }
    }
  }
  return result;
}

export function detailMeetingChanges(course: TimetableCourse, changes: CourseChange[], today: string,
  selection?: { day: Weekday; periods: string[] }) {
  const upcoming = upcomingDays(today);
  const forCourse = changes.filter(change => change.course_no === course.courseNo).sort((a, b) => b.id - a.id);
  const dates = new Set(forCourse.flatMap(change => change.class_days ?? []));
  let selected: MeetingChange | undefined;
  const meetings = [];
  for (const date of [...dates].sort()) {
    if (date < today || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const day = weekdays[(new Date(date).getUTCDay() + 6) % 7];
    const dayChanges = forCourse.filter(change => change.class_days?.includes(date));
    const entries = [];
    for (const block of blocks(course, day)) {
      const change = resolveBlock(block, dayChanges, false);
      const onCards = selection?.day === day && upcoming.get(day) === date &&
        block.some(period => selection.periods.includes(period));
      if (onCards) selected = change;
      entries.push({ change, onCards });
    }
    meetings.push({ date, entries });
  }
  return { selected, meetings };
}
