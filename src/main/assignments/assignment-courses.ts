import { semesterCode } from "../calendar/teaching-terms";
import { courseNumberPattern } from "../timetable/course-selection";
import { AssignmentRequestError, record } from "./assignment-http";

interface MoodleCourse {
  id: number;
  term: string;
  courseNo: string;
  name: string;
  weekly: boolean;
  startAt: number;
}

export function relevantCourses(enrolled: unknown, term: string, roster: string[]) {
  if (!Array.isArray(enrolled)) throw new AssignmentRequestError();
  const rosterNumbers = new Set(roster);
  const courses = enrolled.map((entry): MoodleCourse => {
    const { id, idnumber, fullname, startdate, format } = record(entry);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new AssignmentRequestError();
    const code = typeof idnumber === "string" ? idnumber : "";
    const prefix = /^\d{3}[A-Za-z0-9](?=.)/.exec(code)?.[0] ?? "";
    const courseNo = prefix ? code.slice(4) : "";
    const words = typeof fullname === "string" ? fullname.split(" ") : [];
    const index = words.findIndex((word) => courseNumberPattern.test(word));
    const name = words.slice(index >= 0 && index < words.length - 1 ? index + 1 : 0).join(" ");
    return { id, term: semesterCode(prefix), courseNo, name, weekly: format === "weeks", startAt: typeof startdate === "number" ? startdate : 0 };
  });
  const moodleCourseIds: Record<string, number> = {};
  const weeklyStarts: Record<number, number> = {};
  const byNumber = new Map<string, MoodleCourse[]>();
  for (const course of courses) {
    if (course.weekly && course.startAt > 0 && course.startAt <= 8_640_000_000_000) weeklyStarts[course.id] = course.startAt;
    if (course.courseNo) moodleCourseIds[course.term + course.courseNo] = course.id;
    if (!course.courseNo || (course.term !== term && !rosterNumbers.has(course.courseNo))) continue;
    const siblings = byNumber.get(course.courseNo) ?? [];
    siblings.push(course);
    byNumber.set(course.courseNo, siblings);
  }
  const relevant = new Map([...byNumber.values()].flatMap((siblings) => {
    const current = siblings.filter((course) => course.term === term);
    const selected = current.length ? current :
      siblings.sort((a, b) => b.startAt - a.startAt || b.id - a.id).slice(0, 1);
    return selected.map((course) => {
      // Cross-listed Moodle courses display the first alias on the student's school roster.
      const aliases = course.name.match(/[A-Z0-9]+/g) ?? [];
      const displayNo = [course.courseNo, ...aliases.filter((alias) => courseNumberPattern.test(alias))]
        .find((number) => rosterNumbers.has(number)) ?? course.courseNo;
      return [course.id, { courseNo: displayNo, courseName: course.name }] as const;
    });
  }));
  return { relevant, moodleCourseIds, weeklyStarts };
}
