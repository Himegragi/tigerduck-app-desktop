import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { isWeekday, type ClassMeeting, type CourseEnrollment, type TimetableCourse } from "../../shared/timetable";
import { syllabusWebsite, type CourseSyllabus } from "../../shared/course-syllabus";
import { schoolFetch } from "../school/school-fetch";
import { textContent } from "../school/school-forms";
import { courseRosterPath, SchoolRequestError, type SchoolHttp } from "../school/school-http";

const queryCourseOrigin = "https://querycourse.ntust.edu.tw";
export const courseNumberPattern = /^(?:3[A-Z]{2}|[A-Z]{2}|3[A-Z])[A-Z0-9]{6,7}$/;

type Node = DefaultTreeAdapterTypes.Node;

function parseRoster(html: string) {
  const numbers = new Set<string>();
  const nodes: Node[] = [parse(html)];
  let hasCourseHeader = false;
  for (const node of nodes) {
    if ("childNodes" in node) nodes.push(...node.childNodes);
    if (!("tagName" in node) || node.tagName !== "tr") continue;
    const firstCell = node.childNodes.find((child) => "tagName" in child && child.tagName === "td");
    const number = firstCell && textContent(firstCell).trim();
    if (number && courseNumberPattern.test(number)) numbers.add(number);
    if (/(課程代碼|科目代碼|課程編號|科目編號|課號|Course\s*(?:No\b|Number\b|Code\b))/iu.test(textContent(node))) {
      hasCourseHeader = true;
    }
  }
  if ((!numbers.size && !hasCourseHeader) || numbers.size > 100) {
    throw new Error("Unrecognized school course roster");
  }
  return [...numbers];
}

export async function readEnrollment(http: SchoolHttp, checkSession: () => void) {
  const { url, html } = await http.readCourseRoster(checkSession);
  checkSession();
  if (url.pathname !== courseRosterPath) throw new Error("Unexpected school course roster URL");
  return parseRoster(html);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class CourseQuery {
  private readonly syllabi = new Map<string, Promise<CourseSyllabus | undefined>>();

  constructor(private readonly testOrigin?: string) {}

  syllabus(semester: string, courseNo: string, language: "zh" | "en") {
    const params = new URLSearchParams({ semester, course_no: courseNo, language }).toString();
    const existing = this.syllabi.get(params);
    if (existing) return existing;
    // A fulfilled promise also keeps a confirmed empty answer. Only failures need a retry.
    const result = this.readSyllabus(params).catch(error => {
      this.syllabi.delete(params);
      throw error;
    });
    this.syllabi.set(params, result);
    return result;
  }

  private async readSyllabus(params: string): Promise<CourseSyllabus | undefined> {
    const response = await this.fetchCourseData(`/querycourse/api/coursedetials?${params}`);
    const rows: unknown = await response.json();
    // QueryCourse reports a missing row this way (Mac CourseLookupService.decodeSyllabus).
    if (isRecord(rows) && rows.ClassName === "System.IndexOutOfRangeException") return undefined;
    if (!response.ok || !Array.isArray(rows) || !rows.every(isRecord)) throw new Error("Invalid syllabus response");
    if (!rows.length) return undefined;
    const [row] = rows;
    const text = (key: string) => typeof row[key] === "number" ? String(row[key]) : schoolText(row[key]);
    const methods = [1, 2, 3, 4].map(index => {
      const percent = Number(text(`Instruction_${index}`).replace(/[%％]$/, ""));
      return Number.isFinite(percent) && percent > 0 ? percent : 0;
    });
    const syllabus = {
      grading: text("CourseGrading"), outline: text("CourseObject"), content: text("CourseContent"),
      references: [text("CourseTextbook"), text("CourseRefbook")].filter(Boolean).join("\n\n"),
      notes: text("CourseNote"), objectives: text("CoreAbility"),
      website: syllabusWebsite(text("CourseURL")), other: text("Instruction_other"),
    };
    return Object.values(syllabus).some(Boolean) || methods.some(Boolean) ? { ...syllabus, methods } : undefined;
  }

  async semesters() {
    const entries = await this.request("/QueryCourse/api/semestersinfo");
    return entries.flatMap((entry) => isRecord(entry) && isSemester(entry.Semester)
      ? [{ semester: entry.Semester, open: entry.LoginEnable === true }] : []);
  }

  async openSemester() {
    return (await this.semesters()).find((entry) => entry.open)?.semester;
  }

  async lookup(semester: string, courseNo: string, language: "zh" | "en"): Promise<TimetableCourse> {
    const course = await this.findCourse(semester, courseNo, language);
    if (!course) throw new Error("Missing QueryCourse row for selected course");
    return course;
  }

  async findCourse(semester: string, courseNo: string, language: "zh" | "en") {
    const rows = await this.request("/QueryCourse/api//courses", {
      Semester: semester,
      CourseNo: courseNo,
      CourseName: "",
      CourseTeacher: "",
      Dimension: "",
      CourseNotes: "",
      CampusNotes: "",
      ForeignLanguage: 0,
      OnlyGeneral: 0,
      OnleyNTUST: 0,
      OnlyMaster: 0,
      OnlyUnderGraduate: 0,
      OnlyNode: 0,
      OnlyIntensive: 0,
      Language: language,
    });
    return courseFromRows(rows, semester, courseNo);
  }

  private fetchCourseData(path: string, body?: Record<string, string | number>) {
    return schoolFetch(new URL(path, queryCourseOrigin), {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }, this.testOrigin).catch(() => { throw new SchoolRequestError("unreachable"); });
  }

  private async request(path: string, body?: Record<string, string | number>): Promise<unknown[]> {
    const response = await this.fetchCourseData(path, body);
    if (!response.ok) throw new Error("QueryCourse request failed");
    const value: unknown = await response.json();
    if (!Array.isArray(value)) throw new Error("Invalid QueryCourse response");
    return value;
  }
}

export function isSemester(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,3} *[12Hh]$/.test(value);
}

export function courseFromRows(rows: unknown[], semester: string, courseNo: string) {
  const meetings = new Map<string, ClassMeeting>();
  let schoolName: string | undefined;
  let instructor: string | undefined;
  let enrollment: CourseEnrollment | undefined;
  for (const row of rows) {
    if (!isRecord(row) || row.CourseNo !== courseNo || row.Semester !== semester) continue;
    if (typeof row.CourseName !== "string" || !row.CourseName.trim() ||
        (row.Node != null && typeof row.Node !== "string") ||
        (row.ClassRoomNo != null && typeof row.ClassRoomNo !== "string")) {
      throw new Error("Invalid QueryCourse row");
    }
    schoolName ??= row.CourseName.trim();
    instructor ??= schoolText(row.CourseTeacher);
    enrollment ??= {
      dimension: "", allYear: "", requireOption: "",
      credits: schoolNumber(row.CreditPoint),
      enrolledCount: schoolNumber(row.ChooseStudent),
      maxCount: schoolNumber(row.Restrict2),
    };
    enrollment.dimension ||= schoolText(row.Dimension);
    enrollment.allYear ||= schoolText(row.AllYear);
    enrollment.requireOption ||= schoolText(row.RequireOption);
    const room = row.ClassRoomNo?.trim() ?? "";
    for (const node of (row.Node ?? "").split(",")) {
      const [code, ...periodCharacters] = node.trim();
      const weekday = code === "X" ? "S" : code;
      if (!isWeekday(weekday) || !periodCharacters.length) continue;
      const period = periodCharacters.join("");
      const key = `${weekday}-${period}`;
      if (room || !meetings.has(key)) meetings.set(key, { weekday, period, room });
    }
  }
  if (!schoolName) return undefined;
  return { courseNo, schoolName, instructor, meetings: [...meetings.values()], enrollment };
}

function schoolText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function schoolNumber(value: unknown) {
  const number = typeof value === "number" ? value : Number(schoolText(value));
  return Number.isFinite(number) ? number : 0;
}
