import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { isWeekday, type ClassMeeting, type TimetableCourse } from "../../shared/timetable";
import { schoolSourceUrl } from "../network-endpoints";
import { hasCredentialFields, readSchoolPage } from "../school/school-forms";
import { courseSelectionOrigin, SchoolRequestError, type SchoolHttp } from "../school/school-http";

const queryCourseOrigin = "https://querycourse.ntust.edu.tw";
const rosterUrl = new URL("/ChooseList/D01/D01", courseSelectionOrigin);
export const courseNumberPattern = /^(?:3[A-Z]{2}|[A-Z]{2}|3[A-Z])[A-Z0-9]{6,7}$/;

type Node = DefaultTreeAdapterTypes.Node;

function textContent(node: Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textContent).join("") : "";
}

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

export async function readEnrollment(http: SchoolHttp) {
  const { url, html } = await http.visit(rosterUrl);
  if (url.origin !== rosterUrl.origin || readSchoolPage(html).forms.some(hasCredentialFields)) {
    throw new Error("School course-selection session expired");
  }
  if (url.pathname !== rosterUrl.pathname) throw new Error("Unexpected school course roster URL");
  return parseRoster(html);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class CourseQuery {
  constructor(private readonly testOrigin?: string) {}

  async openSemester() {
    const entries = await this.request("/QueryCourse/api/semestersinfo");
    for (const entry of entries) {
      if (isRecord(entry) && entry.LoginEnable === true && isSemester(entry.Semester)) {
        return entry.Semester;
      }
    }
  }

  async lookup(semester: string, courseNo: string, language: "zh" | "en"): Promise<TimetableCourse> {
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
    const meetings = new Map<string, ClassMeeting>();
    let schoolName: string | undefined;
    for (const row of rows) {
      if (!isRecord(row) || row.CourseNo !== courseNo || row.Semester !== semester) continue;
      if (typeof row.CourseName !== "string" || !row.CourseName.trim() ||
          (row.Node != null && typeof row.Node !== "string") ||
          (row.ClassRoomNo != null && typeof row.ClassRoomNo !== "string")) {
        throw new Error("Invalid QueryCourse row");
      }
      schoolName ??= row.CourseName.trim();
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
    if (!schoolName) throw new Error("Missing QueryCourse row for selected course");
    return { courseNo, schoolName, meetings: [...meetings.values()] };
  }

  private async request(path: string, body?: Record<string, string | number>): Promise<unknown[]> {
    const url = schoolSourceUrl(new URL(path, queryCourseOrigin).href, this.testOrigin)!;
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }).catch(() => { throw new SchoolRequestError("unreachable"); });
    if (!response.ok) throw new Error("QueryCourse request failed");
    const value: unknown = await response.json();
    if (!Array.isArray(value)) throw new Error("Invalid QueryCourse response");
    return value;
  }
}

export function isSemester(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,3} *[12Hh]$/.test(value);
}
