import type { Locator } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeSchoolLogin } from "./school-login";

export const timetableCourseNo = "CS1234567";
export const timetableSemester = "1232";

/** A course the fake roster lists besides the main one. `node` uses the school's format, e.g. "M3, M4". */
export interface ExtraCourse {
  courseNo: string;
  courseName: string;
  node: string;
  room: string;
  credits?: number;
  requireOption?: string;
}

/**
 * A school whose course selection lists `courseName` (Monday periods 1-2 in IB-301, Saturday and
 * Sunday period 2 in TR-202) for the fixture student, on top of the fake school login.
 */
export function fakeTimetable(
  courseName: string,
  options: {
    term?: string;
    courseNo?: string;
    closed?: boolean;
    historical?: boolean;
    secondHistoricalCourse?: boolean;
    overlap?: boolean;
    selectionCookie?: string;
    extraCourses?: ExtraCourse[];
    secondRoomNode?: string;
    allYear?: string;
    requireOption?: string;
    /** The course language the app must request, which follows its display language. */
    language?: "en" | "zh";
    /** The student IDs the school accepts, as in `fakeSchoolLogin`. */
    studentIds?: readonly string[];
    importedCourse?: (semester: string, courseNo: string) => {
      CourseName: string; Node: string; ClassRoomNo: string; CreditPoint?: number;
    };
  } = {},
): RequestListener {
  const courseNo = options.courseNo ?? timetableCourseNo;
  const term = options.term ?? timetableSemester;
  const overlappingCourse = "CS2345678";
  const selectionCookie = options.selectionCookie ?? "selection=yes";
  const extraCourses = options.extraCourses ?? [];
  const login = fakeSchoolLogin({ studentIds: options.studentIds });
  return async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (path === "/course-callback") {
      response.setHeader("Set-Cookie", `${selectionCookie}; Path=/; Secure; HttpOnly`);
    }
    if (path === "/ChooseList/D01/D01") {
      if (request.headers.cookie !== selectionCookie) {
        return response.writeHead(302, {
          location: "https://ssoam2.ntust.edu.tw/account/login?service=courses",
        }).end();
      }
      return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`
        <table><tr><th>Course number</th></tr>
        <tr><td>${courseNo}</td><td>Selected</td></tr>
        ${options.overlap ? `<tr><td>${overlappingCourse}</td><td>Selected</td></tr>` : ""}
        ${extraCourses.map((course) => `<tr><td>${course.courseNo}</td><td>Selected</td></tr>`).join("")}
        </table>
      `);
    }
    if (options.historical && path === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
      return response.end(`<div class="box"><div class="box-header"><h2>歷年學業成績列表</h2></div>
        <table><tr><td>1</td><td>1222</td><td>CS7654321</td><td>Algorithms</td><td>3</td>
        <td>A</td><td></td><td></td><td>N</td></tr>
        ${options.secondHistoricalCourse ? "<tr><td>2</td><td>1222</td><td>CS7654322</td><td>Systems</td><td>3</td><td>A</td><td></td><td></td><td>N</td></tr>" : ""}
        </table></div>`);
    }
    if (path === "/QueryCourse/api/semestersinfo" && request.method === "GET") {
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
        { Semester: "1241", LoginEnable: false },
        { Semester: "unrecognized", LoginEnable: true },
        { Semester: term, LoginEnable: !options.closed },
        { Semester: "1222", LoginEnable: !options.closed },
        { Semester: "1212", LoginEnable: false },
      ]));
    }
    if (path === "/QueryCourse/api//courses" && request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      if (options.secondHistoricalCourse && body.Semester === "1222" && body.CourseNo === "CS7654322") {
        return response.end(JSON.stringify([{ Semester: "1222", CourseNo: "CS7654322", CourseName: "Systems", Node: "F3" }]));
      }
      if (options.historical && body.Semester === "1222" && body.CourseNo === "CS7654321") {
        return response.end(JSON.stringify([
          { Semester: "1222", CourseNo: "CS7654321", CourseName: "Algorithms", Node: "W3", ClassRoomNo: "IB-201" },
        ]));
      }
      if (options.overlap && body.CourseNo === overlappingCourse) {
        return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
          { Semester: term, CourseNo: overlappingCourse, CourseName: "Networks", Node: "M2", ClassRoomNo: "TR-101" },
        ]));
      }
      const extra = extraCourses.find((course) => course.courseNo === body.CourseNo);
      if (options.importedCourse && typeof body.Semester === "string" && typeof body.CourseNo === "string" &&
          (body.Semester !== term || (body.CourseNo !== courseNo && !extra))) {
        if (request.headers.cookie || request.headers.authorization) return response.writeHead(400).end();
        const row = options.importedCourse(body.Semester, body.CourseNo);
        return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
          { Semester: body.Semester, CourseNo: body.CourseNo, ...row },
        ]));
      }
      if (request.headers["content-type"] !== "application/json" ||
          body.Semester !== term || (body.CourseNo !== courseNo && !extra) || body.Language !== (options.language ?? "en") ||
          body.OnleyNTUST !== 0) {
        return response.writeHead(400).end();
      }
      const rows = extra
        ? [{ Semester: term, CourseNo: extra.courseNo, CourseName: extra.courseName, Node: extra.node, ClassRoomNo: extra.room,
          CreditPoint: extra.credits, RequireOption: extra.requireOption }]
        : [
          { Semester: "1241", CourseNo: courseNo, CourseName: "Other semester", Node: "M1", ClassRoomNo: "IB-999" },
          { Semester: term, CourseNo: courseNo, CourseName: courseName, Node: "M1, M2", ClassRoomNo: "IB-301",
            CourseTeacher: "  王明 / Ada Lin  ", CreditPoint: "2.50", ChooseStudent: 17, Restrict1: "20", Restrict2: "32" },
          { Semester: term, CourseNo: courseNo, CourseName: courseName, Node: options.secondRoomNode ?? "X2, U2", ClassRoomNo: "TR-202",
            Dimension: "Humanities", AllYear: options.allYear ?? "F", RequireOption: options.requireOption ?? "R" },
        ];
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(rows));
    }
    return login(request, response);
  };
}

export async function openCourseEditor(course: Locator, action: "Rename" | "Edit color" = "Rename") {
  await course.click({ button: "right" });
  await course.page().getByRole("menuitem", { name: action, exact: true }).click();
}
