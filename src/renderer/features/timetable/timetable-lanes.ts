import { periods, type TimetableCourse, type Weekday } from "../../../shared/timetable";

const periodOrder = Object.keys(periods);

interface Block {
  course: TimetableCourse;
  room: string;
  start: number;
  end: number;
}

export function weekdayLanes(courses: TimetableCourse[], day: Weekday, visiblePeriods: string[]) {
  const rows: (Block | undefined)[][] = visiblePeriods.map(() => []);
  const blocks: Block[] = [];
  for (const course of courses) {
    const rooms = new Map(course.meetings.filter((meeting) => meeting.weekday === day)
      .map((meeting) => [meeting.period, meeting.room]));
    let block: Block | undefined;
    for (const [index, period] of visiblePeriods.entries()) {
      const room = rooms.get(period);
      if (room === undefined) continue;
      const precedingPeriod = periodOrder[periodOrder.indexOf(period) - 1];
      if (block && block.end === index && precedingPeriod === visiblePeriods[index - 1]) {
        block.end++;
      } else {
        block = { course, room, start: index, end: index + 1 };
        blocks.push(block);
      }
    }
  }

  // Keep a lane for the entire block, reusing it as soon as the previous course ends.
  const ends: number[] = [];
  const widths: number[] = visiblePeriods.map(() => 1);
  let groupStart = 0;
  let groupEnd = 0;
  for (const block of blocks.sort((a, b) => a.start - b.start)) {
    if (block.start >= groupEnd) {
      widths.fill(ends.length, groupStart, groupEnd);
      ends.length = 0;
      groupStart = block.start;
    }
    let lane = ends.findIndex((end) => end <= block.start);
    if (lane === -1) lane = ends.length;
    ends[lane] = block.end;
    groupEnd = Math.max(groupEnd, block.end);
    for (let row = block.start; row < block.end; row++) rows[row][lane] = block;
  }
  widths.fill(ends.length, groupStart, groupEnd);
  // Table columns share boundaries across the day. A group of two uses halves
  // even if another group on the same day uses thirds.
  const edges = new Set([0, 1]);
  for (const width of new Set(widths)) {
    for (let lane = 1; lane < width; lane++) edges.add(lane / width);
  }
  const boundaries = [...edges].sort((a, b) => a - b);
  return { rows, widths, boundaries };
}
