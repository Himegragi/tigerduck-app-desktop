import type { CalendarEvent } from "../../../shared/calendar";
import type { CourseChange } from "../../../shared/course-changes";
import { periods, weekdays, type Timetable, type TimetableCourse, type Weekday } from "../../../shared/timetable";

export type ChangedLocation = { kind: "room"; room: string } | { kind: "online" };

/** One class a course holds on one Taipei day after that day's course changes, as the home cards show it. */
export interface ClassSlot {
  id: string;
  courseNo: string;
  start: Date;
  end: Date;
  /** The timetable's room for the class's periods, before any change; empty when the timetable has none. */
  room: string;
  /** The room or online change that applies to this class, if any. */
  changedLocation?: ChangedLocation;
}

const periodOrder = Object.keys(periods);
const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function weekdayOf(day: string): Weekday {
  return weekdays[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7];
}

function taipeiTime(day: string, time: string) {
  return new Date(`${day}T${time}:00+08:00`);
}

function periodTimes(period: string) {
  return periods[period as keyof typeof periods];
}

/** Consecutive known periods, in timetable order. Periods without a known time are left out. */
function runs(dayPeriods: Set<string>) {
  const result: string[][] = [];
  let current: string[] | undefined;
  for (const period of periodOrder) {
    if (!dayPeriods.has(period)) {
      current = undefined;
      continue;
    }
    if (!current) result.push(current = []);
    current.push(period);
  }
  return result;
}

function covers(change: CourseChange, period: string) {
  return change.periods == null || change.periods.includes(period);
}

/** The timetable rooms of `periodsOfClass` on `weekday`, each once, as the Mac app's `CourseBlockRoom` joins them. */
function timetableRoom(course: TimetableCourse, weekday: Weekday, periodsOfClass: string[]) {
  const rooms = course.meetings
    .filter((meeting) => meeting.weekday === weekday && periodsOfClass.includes(meeting.period))
    .flatMap((meeting) => meeting.room.split(/[、，,]/))
    .map((room) => room.trim())
    .filter(Boolean);
  return [...new Set(rooms)].join(", ");
}

function changedLocation(change: CourseChange): ChangedLocation | undefined {
  if (change.kind === "room" && change.room) return { kind: "room", room: change.room };
  if (change.kind === "online") return { kind: "online" };
  return undefined;
}

function changedTime(kind: "start" | "end", changes: CourseChange[]) {
  const time = changes.find((change) => change.kind === kind)?.[kind];
  return time && validTime.test(time) ? time : undefined;
}

function sameLocation(a: ChangedLocation | undefined, b: ChangedLocation | undefined) {
  return a?.kind === b?.kind && (a?.kind !== "room" || a.room === (b as typeof a).room);
}

/**
 * The held classes of one consecutive run of periods, following the Mac app's `CourseMeeting`:
 * start and end changes move the meeting (both are ignored when they would invert it), and the
 * run splits where cancellation or the changed location differs. Cancelled pieces are dropped.
 */
function meetingSlots(
  course: TimetableCourse, weekday: Weekday, day: string, run: string[], dayChanges: CourseChange[],
): ClassSlot[] {
  const { courseNo } = course;
  const timetableStart = taipeiTime(day, periodTimes(run[0])[0]);
  const timetableEnd = taipeiTime(day, periodTimes(run[run.length - 1])[1]);
  let applied = dayChanges.filter((change) => run.some((period) => covers(change, period)));
  let start = taipeiTime(day, changedTime("start", applied) ?? periodTimes(run[0])[0]);
  let end = taipeiTime(day, changedTime("end", applied) ?? periodTimes(run[run.length - 1])[1]);
  if (end <= start) {
    start = timetableStart;
    end = timetableEnd;
    applied = applied.filter((change) => change.kind !== "start" && change.kind !== "end");
  }
  const cancelled = (period: string) => applied.some((change) => change.kind === "cancelled" && covers(change, period));
  const location = (period: string) => applied.filter((change) => covers(change, period))
    .map(changedLocation).find(Boolean);

  const pieceRuns: string[][] = [];
  for (const period of run) {
    const last = pieceRuns.at(-1)?.at(-1);
    if (last && cancelled(last) === cancelled(period) && sameLocation(location(last), location(period))) {
      pieceRuns[pieceRuns.length - 1].push(period);
    } else {
      pieceRuns.push([period]);
    }
  }
  const clamp = (time: Date) => new Date(Math.min(Math.max(time.getTime(), start.getTime()), end.getTime()));
  const pieces = pieceRuns.map((periodsOfPiece, index) => ({
    periods: periodsOfPiece,
    start: index === 0 ? start : clamp(taipeiTime(day, periodTimes(periodsOfPiece[0])[0])),
    end: index === pieceRuns.length - 1 ? end : clamp(taipeiTime(day, periodTimes(periodsOfPiece.at(-1)!)[1])),
  })).filter((piece) => piece.start < piece.end);

  if (!pieces.length) {
    // Every piece was squeezed out by the changed times: the meeting stays whole.
    return run.every(cancelled) ? [] : [{
      id: `${courseNo}/${day}/${run[0]}`, courseNo, start, end, room: timetableRoom(course, weekday, run),
    }];
  }
  return pieces.flatMap((piece, index): ClassSlot[] => {
    if (cancelled(piece.periods[0])) return [];
    const changed = location(piece.periods[0]);
    return [{
      id: `${courseNo}/${day}/${piece.periods[0]}`,
      courseNo,
      start: index === 0 ? start : piece.start,
      end: index === pieces.length - 1 ? end : piece.end,
      room: timetableRoom(course, weekday, piece.periods),
      ...(changed && { changedLocation: changed }),
    }];
  });
}

/** The classes held on `day` (a Taipei `YYYY-MM-DD` date) after that day's course changes, sorted by start. */
export function classSlotsOn(day: string, timetable: Timetable, changes: CourseChange[]): ClassSlot[] {
  const weekday = weekdayOf(day);
  const newestFirst = changes.filter((change) => change.class_days?.includes(day)).toSorted((a, b) => b.id - a.id);
  return timetable.courses.flatMap((course) => {
    const dayPeriods = new Set(course.meetings.filter((meeting) => meeting.weekday === weekday)
      .map((meeting) => meeting.period));
    const dayChanges = newestFirst.filter((change) => change.course_no === course.courseNo);
    return runs(dayPeriods).flatMap((run) => meetingSlots(course, weekday, day, run, dayChanges));
  }).sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Whether the school holds classes on `day`, as the Mac app's `QuietDayCalendar` decides: the day
 * falls in a term (any day does while no term is known) and no holiday covers it.
 */
export function isClassDay(day: string, events: CalendarEvent[]): boolean {
  const terms = new Map<string, { start?: string; end?: string }>();
  for (const event of events) {
    if (event.source !== "semester") continue;
    const term = terms.get(event.term) ?? {};
    term[event.boundary] = event.start;
    terms.set(event.term, term);
  }
  const spans = [...terms.values()].filter((term) => term.start && term.end);
  const inSession = !spans.length || spans.some((term) => term.start! <= day && day <= term.end!);
  const holiday = events.some((event) => event.source === "holiday" && event.start <= day && day <= event.end);
  return inSession && !holiday;
}
