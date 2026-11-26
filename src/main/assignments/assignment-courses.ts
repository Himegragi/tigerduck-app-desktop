import { hasCredentialFields, readSchoolPage } from "../school/school-forms";
import { courseSelectionOrigin, type SchoolHttp } from "../school/school-http";
import { AssignmentRequestError, jsonRequest, record } from "./assignment-http";

const courseNoPattern = /^(?:3[A-Z]{2}|[A-Z]{2}|3[A-Z])[A-Z0-9]{6,7}$/;
const termPattern = /^\d{3}[12H]$/i;
const taipeiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
});

export async function teachingTerm(backendOrigin = "https://api.tigerduck.app") {
  const today = taipeiDate.format(new Date());
  try {
    const { semesters } = record(await jsonRequest(new URL("/v4/calendar/semesters", backendOrigin)));
    if (!Array.isArray(semesters)) throw new AssignmentRequestError();
    const terms = semesters.map(record)
      .filter(({ code, start }) => typeof code === "string" && termPattern.test(code) &&
        typeof start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(start))
      .map(({ code, start }) => ({ code: (code as string).toUpperCase(), start: start as string }))
      .sort((a, b) => a.start.localeCompare(b.start));
    const term = terms.findLast(({ start }) => start <= today) ?? terms[0];
    if (term) return term.code;
  } catch {
    // Use the Taipei month estimate when the optional academic calendar is unavailable.
  }
  const [year, month] = today.split("-").map(Number);
  return `${year - 1911 - Number(month < 8)}${month >= 2 && month <= 7 ? 2 : 1}`;
}

export async function teachingTermRoster(
  courseSelection: SchoolHttp, schoolOrigin: string | undefined, term: string, previous: string[],
) {
  const catalog = await jsonRequest(
    new URL("/QueryCourse/api/semestersinfo", schoolOrigin ?? "https://querycourse.ntust.edu.tw"),
  );
  if (!Array.isArray(catalog)) throw new AssignmentRequestError();
  const openTerm = catalog.map(record).find(({ Semester, LoginEnable }) =>
    LoginEnable === true && typeof Semester === "string" && termPattern.test(Semester));
  // D01 lists the selection term, which can be ahead of the teaching term.
  if (openTerm && (openTerm.Semester as string).toUpperCase() !== term) return previous;

  const page = await courseSelection.visit(new URL("/ChooseList/D01/D01", courseSelectionOrigin));
  if (page.url.origin !== courseSelectionOrigin || readSchoolPage(page.html).forms.some(hasCredentialFields)) {
    throw new AssignmentRequestError("session-expired");
  }
  const courseNos = [...page.html.matchAll(/<tr>\s*<td>\s*([A-Z0-9]+)\s*<\/td>/gi)]
    .map((match) => match[1].toUpperCase()).filter((number) => courseNoPattern.test(number));
  return [...new Set(courseNos)];
}

interface MoodleCourse {
  id: number;
  term: string;
  courseNo: string;
  name: string;
  startAt: number;
}

export function relevantCourses(enrolled: unknown, term: string, roster: string[]) {
  if (!Array.isArray(enrolled)) throw new AssignmentRequestError();
  const rosterNumbers = new Set(roster);
  const courses = enrolled.map((entry): MoodleCourse => {
    const { id, idnumber, fullname, startdate } = record(entry);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new AssignmentRequestError();
    const code = typeof idnumber === "string" ? idnumber : "";
    const prefix = /^\d{3}[A-Za-z0-9](?=.)/.exec(code)?.[0].toUpperCase() ?? "";
    const courseNo = prefix ? code.slice(4) : "";
    const words = typeof fullname === "string" ? fullname.split(" ") : [];
    const index = words.findIndex((word) => courseNoPattern.test(word));
    const name = words.slice(index >= 0 && index < words.length - 1 ? index + 1 : 0).join(" ");
    return { id, term: prefix, courseNo, name, startAt: typeof startdate === "number" ? startdate : 0 };
  });
  const byNumber = new Map<string, MoodleCourse[]>();
  for (const course of courses) {
    if (!course.courseNo || (course.term !== term && !rosterNumbers.has(course.courseNo))) continue;
    const siblings = byNumber.get(course.courseNo) ?? [];
    siblings.push(course);
    byNumber.set(course.courseNo, siblings);
  }
  return new Map([...byNumber.values()].flatMap((siblings) => {
    const current = siblings.filter((course) => course.term === term);
    const selected = current.length ? current :
      siblings.sort((a, b) => b.startAt - a.startAt || b.id - a.id).slice(0, 1);
    return selected.map((course) => {
      // Cross-listed Moodle courses display the first alias on the student's school roster.
      const aliases = course.name.match(/[A-Z0-9]+/g) ?? [];
      const displayNo = [course.courseNo, ...aliases.filter((alias) => courseNoPattern.test(alias))]
        .find((number) => rosterNumbers.has(number)) ?? course.courseNo;
      return [course.id, { courseNo: displayNo, courseName: course.name }] as const;
    });
  }));
}
