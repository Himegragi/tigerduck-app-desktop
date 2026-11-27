import { periods, weekdays, type Timetable, type Weekday } from "../../../shared/timetable";

/** One class a course holds on one Taipei day, as the home cards show it. */
export interface ClassSlot {
  id: string;
  courseNo: string;
  start: Date;
  end: Date;
}

const periodOrder = Object.keys(periods);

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

/** The classes held on `day` (a Taipei `YYYY-MM-DD` date), sorted by start. */
export function classSlotsOn(day: string, timetable: Timetable): ClassSlot[] {
  const weekday = weekdayOf(day);
  const slots: ClassSlot[] = [];
  for (const course of timetable.courses) {
    const dayPeriods = new Set(course.meetings.filter((meeting) => meeting.weekday === weekday)
      .map((meeting) => meeting.period));
    for (const run of runs(dayPeriods)) {
      slots.push({
        id: `${course.courseNo}/${day}/${run[0]}`,
        courseNo: course.courseNo,
        start: taipeiTime(day, periodTimes(run[0])[0]),
        end: taipeiTime(day, periodTimes(run[run.length - 1])[1]),
      });
    }
  }
  return slots.sort((a, b) => a.start.getTime() - b.start.getTime());
}
