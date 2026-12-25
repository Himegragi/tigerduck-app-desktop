import type { RequestListener } from "node:http";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./school-login";

const course = (id: number, idnumber: string, fullname: string, startdate = 0) =>
  ({ id, idnumber, fullname, startdate });
const assignment = (id: number, name: string, duedate = 0, nosubmissions = 0) =>
  ({ id, cmid: 1000 + id, name, duedate, nosubmissions });

export function fakeAssignmentSchool({
  reportTitle = "Group network report",
  reportSubmitted = true,
  failReportStatus = false,
  selectionTerm = "1142",
  enrollmentTerm = "1142",
  networkCourseTerm = "",
  networkCourseNo = "CS200001",
  networkFormat = "topics",
  networkStart = 1_755_000_000,
  rosterCourse = "CS200001",
  webserviceToken = "fixture-webservice-token",
  replacementCourseToken = "",
  graphDueAt = 2_050_272_000,
  reportDueAt = 0,
  memberCourses = new Map<number, { id: number; fullname: string }[]>(),
  extraNetworkAssignments = [] as ReturnType<typeof assignment>[],
  extraAlgorithmAssignments = [] as ReturnType<typeof assignment>[],
  assignmentStatus = new Map<number, unknown>(),
  droppedAssignmentStatuses = new Set<number>(),
} = {}): RequestListener {
  const networksEnrollmentTerm = networkCourseTerm || enrollmentTerm;
  let validToken = webserviceToken;
  const signIn = () => fakeSchoolLogin({
    mobileToken: Buffer.from(`fixture-signature:::${validToken}:::`).toString("base64url"),
  });
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const json = (value: unknown) =>
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname === "/QueryCourse/api/semestersinfo") {
      return json([{ Semester: selectionTerm, LoginEnable: true }]);
    }
    if (url.pathname === "/ChooseList/D01/D01") {
      return response.end(`<table><tr><td>${rosterCourse}</td></tr></table>`);
    }
    if (url.pathname !== "/webservice/rest/server.php") return signIn()(request, response);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
    if (request.method !== "POST" ||
        url.searchParams.get("moodlewsrestformat") !== "json") {
      return response.writeHead(400).end();
    }
    const singleCourse = url.searchParams.get("wsfunction") === "mod_assign_get_assignments" &&
      fields.has("courseids[0]") && !fields.has("courseids[1]");
    if (singleCourse && replacementCourseToken) validToken = replacementCourseToken;
    if (fields.get("wstoken") !== validToken) {
      return json({ exception: "moodle_exception", errorcode: "invalidtoken" });
    }
    switch (url.searchParams.get("wsfunction")) {
      case "core_course_get_courses_by_field":
        if (fields.get("field") !== "id" || fields.get("value") !== "3") break;
        return json({ courses: [{ id: 3, summary: "<p>Course overview</p><p>Routing &amp; switching across networks.</p>" }] });
      case "core_webservice_get_site_info":
        return json({ userid: 42 });
      case "core_enrol_get_users_courses":
        if (memberCourses.has(Number(fields.get("userid")))) return json(memberCourses.get(Number(fields.get("userid"))));
        if (fields.get("userid") !== "42") break;
        return json([
          course(1, `${enrollmentTerm}CS100001`, `${enrollmentTerm} CS100001 Algorithms`, 1_770_000_000),
          course(2, "1141CS100001", "1141 CS100001 Previous Algorithms"),
          { ...course(3, `${networksEnrollmentTerm}${networkCourseNo}`, `${networksEnrollmentTerm} ${networkCourseNo} Networks`, networkStart), format: networkFormat },
          course(4, `1132${networkCourseNo}`, `1132 ${networkCourseNo} Previous Networks`, 1_740_000_000),
          course(5, "1141CS300001", "1141 CS300001 History"),
        ]);
      case "mod_assign_get_assignments": {
        if (fields.get("capabilities[0]") !== "mod/assign:submit") break;
        const courses = new Map([
          [1, [
            assignment(11, "Graph traversal", graphDueAt),
            ...extraAlgorithmAssignments,
          ]],
          [2, [assignment(21, "Old algorithms homework")]],
          [3, [assignment(31, reportTitle, reportDueAt), ...extraNetworkAssignments]],
          [4, [assignment(41, "Old networks homework")]],
          [5, [assignment(51, "Old history homework")]],
        ]);
        return json({
          courses: [...fields.entries()].filter(([name]) => /^courseids\[\d+\]$/.test(name))
            .map(([, value]) => ({ id: Number(value), assignments: courses.get(Number(value)) ?? [] })),
        });
      }
      case "mod_assign_get_submission_status":
        if (fields.get("userid") !== "42") break;
        if (droppedAssignmentStatuses.has(Number(fields.get("assignid")))) {
          request.socket.destroy();
          return;
        }
        if (assignmentStatus.has(Number(fields.get("assignid")))) {
          return json(assignmentStatus.get(Number(fields.get("assignid"))));
        }
        if (fields.get("assignid") === "31" && failReportStatus) {
          return json({ exception: "moodle_exception", errorcode: "sitemaintenance" });
        }
        return json({
          lastattempt: {
            submission: { status: "new", timemodified: 0 },
            teamsubmission: reportSubmitted && fields.get("assignid") === "31"
              ? { status: "submitted", timemodified: 1_776_000_000 }
              : undefined,
          },
        });
    }
    return response.writeHead(400).end();
  };
}

export const fakeTeachingTerm = withFakeTigerDuckLogin((request, response) => {
  if (request.url !== "/v4/calendar/semesters") return response.writeHead(404).end();
  return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    revision: 1,
    semesters: [{ code: "1142", start: "2026-02-01", end: "2026-07-31" }],
    holidays: [],
  }));
});
