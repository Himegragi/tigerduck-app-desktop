import type { CourseMember } from "../shared/course-members";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";

function placement(shortName: string) {
  switch (shortName) {
    case "editingteacher": return 0;
    case "teacher": return 1;
    case "auditor_student": return 3;
    case "student": return 4;
    default: return 2;
  }
}

function compareRoles(a: CourseMember["role"], b: CourseMember["role"]) {
  const order = placement(a.shortName) - placement(b.shortName);
  if (order || placement(a.shortName) !== 2) return order;
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
}

export async function fetchCourseMembers(courseId: number, token: string, schoolOrigin?: string): Promise<CourseMember[]> {
  const client = new AssignmentMoodleClient(token, schoolOrigin);
  const [site, enrolled] = await Promise.all([
    client.call("core_webservice_get_site_info"),
    client.call("core_enrol_get_enrolled_users", {
      courseid: String(courseId), "options[0][name]": "userfields", "options[0][value]": "id,fullname,idnumber,roles",
    }),
  ]);
  const ownId = record(site).userid;
  if (!Number.isSafeInteger(ownId) || !Array.isArray(enrolled)) throw new AssignmentRequestError();
  const members = enrolled.map(raw => {
    const { id, fullname, idnumber, roles } = record(raw);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof fullname !== "string" ||
        (roles != null && !Array.isArray(roles))) throw new AssignmentRequestError();
    const assigned = (roles ?? []).map((value: unknown) => {
      const { shortname, name, sortorder } = record(value);
      if (typeof shortname !== "string") throw new AssignmentRequestError();
      return { shortName: shortname, name: typeof name === "string" && name || shortname,
        sortOrder: typeof sortorder === "number" ? sortorder : 0 };
    });
    const role = assigned.sort(compareRoles)[0] ?? { shortName: "student", name: "", sortOrder: 0 };
    const full = fullname.trim();
    const parts = /^([^@]*)@\s*(.+)$/u.exec(full);
    const reversed = /^(.+?)\s+(\S*\d\S*)@$/u.exec(full);
    return { id, role, isMe: id === ownId, name: parts?.[2].trim() || reversed?.[1] || full,
      studentId: (typeof idnumber === "string" && idnumber.trim()) || parts?.[1].trim() || reversed?.[2] || "" };
  });
  const collator = new Intl.Collator(undefined, { numeric: true });
  return members.sort((a, b) => {
    const order = compareRoles(a.role, b.role);
    if (order) return order;
    if (placement(a.role.shortName) >= 3 && a.studentId !== b.studentId) {
      if (!a.studentId) return 1;
      if (!b.studentId) return -1;
      return collator.compare(a.studentId, b.studentId);
    }
    return collator.compare(a.name, b.name) || a.id - b.id;
  });
}
