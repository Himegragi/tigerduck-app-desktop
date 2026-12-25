import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "../assignments/assignment-http";

export function readableText(node: DefaultTreeAdapterTypes.Node): string {
  if ("value" in node) return node.value;
  if (!("childNodes" in node)) return "";
  if ("tagName" in node && ["script", "style"].includes(node.tagName)) return "";
  const body = node.childNodes.map(readableText).join("");
  return "tagName" in node && /^(br|p|div|li|tr|h[1-6])$/.test(node.tagName) ? body + "\n" : body;
}

export async function courseSummary(client: AssignmentMoodleClient, id: number) {
  const { courses } = record(await client.call("core_course_get_courses_by_field", {
    field: "id", value: String(id), moodlewssettingfilter: "true",
  }));
  if (!Array.isArray(courses)) throw new AssignmentRequestError();
  const course = courses.map(record).find(item => item.id === id);
  if (typeof course?.summary !== "string") return "";
  const summary = readableText(parseFragment(course.summary)).trim();
  const comparable = (value: string) => value.replace(/\s+/g, "").toLowerCase();
  const names = [course.fullname, course.displayname, course.idnumber, course.shortname];
  const repeatsName = names.some(name => typeof name === "string" && comparable(name) === comparable(summary));
  return /\p{L}/u.test(summary) && !repeatsName ? summary : "";
}
