import { parseFragment } from "parse5";
import { isMoodleActivity, type MoodleGradeReport } from "../shared/moodle-grades";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";
import { readableText } from "./moodle/course-summary";

function plainText(value: unknown) {
  return typeof value === "string" ? readableText(parseFragment(value)).trim() : "";
}

export async function readMoodleGrades(client: AssignmentMoodleClient, courseId: number): Promise<MoodleGradeReport> {
  const { userid } = record(await client.call("core_webservice_get_site_info"));
  if (typeof userid !== "number" || !Number.isSafeInteger(userid) || userid <= 0) throw new AssignmentRequestError();
  const { usergrades } = record(await client.call("gradereport_user_get_grade_items", {
    courseid: String(courseId), userid: String(userid),
  }));
  if (!Array.isArray(usergrades)) throw new AssignmentRequestError();
  const student = usergrades.map(record).find(row => row.userid === userid);
  const report: MoodleGradeReport = { items: [] };
  if (!student) return report;
  if (!Array.isArray(student.gradeitems)) throw new AssignmentRequestError();
  for (const raw of student.gradeitems) {
    const item = record(raw);
    if (item.gradeishidden || item.itemtype === "category" || typeof item.graderaw !== "number") continue;
    const grade = plainText(item.gradeformatted);
    if (!grade || grade === "-") continue;
    if (typeof item.id !== "number") throw new AssignmentRequestError();
    const row = { id: item.id, name: plainText(item.itemname), grade,
      maximum: typeof item.grademax === "number" ? item.grademax : undefined };
    if (item.itemtype === "course") report.total ??= row;
    else {
      const activity = { module: item.itemmodule, cmid: item.cmid };
      report.items.push({ ...row, feedback: plainText(item.feedback) || undefined,
        activity: item.itemtype === "mod" && isMoodleActivity(activity) ? activity : undefined });
    }
  }
  return report;
}
