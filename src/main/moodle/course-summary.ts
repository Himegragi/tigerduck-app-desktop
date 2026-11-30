import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { AssignmentMoodleClient, assignmentError, record } from "../assignments/assignment-http";
import type { SchoolLogin, SchoolSession } from "../school/school-login";

function readableText(node: DefaultTreeAdapterTypes.Node): string {
  if ("value" in node) return node.value;
  if (!("childNodes" in node)) return "";
  if ("tagName" in node && ["script", "style"].includes(node.tagName)) return "";
  const body = node.childNodes.map(readableText).join("");
  return "tagName" in node && /^(br|p|div|li|tr|h[1-6])$/.test(node.tagName) ? body + "\n" : body;
}

export async function courseSummary(id: number, school: SchoolLogin, session: SchoolSession, origin?: string) {
  let connection = session.connection ?? await school.renewSession(session);
  for (let attempt = 0; connection && school.getSession() === session; attempt++) {
    const client = new AssignmentMoodleClient(connection.moodleToken.wstoken, origin);
    try {
      const { courses } = record(await client.call("core_course_get_courses_by_field", {
        field: "id", value: String(id), moodlewssettingfilter: "true",
      }));
      if (!Array.isArray(courses) || school.getSession() !== session) return "";
      const course = courses.map(record).find(item => item.id === id);
      if (typeof course?.summary !== "string") return "";
      const summary = readableText(parseFragment(course.summary)).trim();
      const comparable = (value: string) => value.replace(/\s+/g, "").toLowerCase();
      const names = [course.fullname, course.displayname, course.idnumber, course.shortname];
      const repeatsName = names.some(name => typeof name === "string" && comparable(name) === comparable(summary));
      return /\p{L}/u.test(summary) && !repeatsName ? summary : "";
    } catch (error) {
      if (attempt > 0 || assignmentError(error) !== "session-expired") throw error;
      connection = await school.renewSession(session, connection);
    }
  }
  return "";
}
