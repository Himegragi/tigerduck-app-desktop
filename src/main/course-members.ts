import { parseFragment } from "parse5";
import type { CourseMember, MemberProfile } from "../shared/course-members";
import { bodyParts } from "./course-announcements";
import { assignmentError, AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";
import { textContent } from "./school/school-forms";

function groupNames(groups: unknown) {
  return Array.isArray(groups) ? groups.map(group => record(group).name)
    .filter((name): name is string => typeof name === "string")
    .map(name => textContent(parseFragment(name)).trim()).filter(Boolean) : [];
}

function plain(html: unknown) {
  return typeof html === "string"
    ? bodyParts(parseFragment(html)).map(part => part.text).join("").replace(/\s+/g, " ").trim() : "";
}

/** Like Mac: a tick or a date arrives as a number that means nothing as text, and so is left out. */
function customFields(fields: unknown) {
  return Array.isArray(fields) ? fields.flatMap(raw => {
    const field = record(raw);
    const name = plain(field.name), value = plain(field.value);
    return name && value && field.type !== "checkbox" && field.type !== "datetime" ? [{ name, value }] : [];
  }) : [];
}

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

export function moodlePersonName(fullName: string) {
  const full = fullName.trim();
  const parts = /^([^@]*)@\s*(.+)$/u.exec(full);
  const reversed = /^(.+?)\s+(\S*\d\S*)@$/u.exec(full);
  return { name: parts?.[2].trim() || reversed?.[1] || full, studentId: parts?.[1].trim() || reversed?.[2] || "" };
}

export async function fetchCourseMembers(client: AssignmentMoodleClient, courseId: number): Promise<CourseMember[]> {
  const [site, enrolled] = await Promise.all([
    client.call("core_webservice_get_site_info"),
    client.call("core_enrol_get_enrolled_users", {
      courseid: String(courseId), "options[0][name]": "userfields", "options[0][value]": "id,fullname,idnumber,email,groups,roles,description,interests,customfields",
    }),
  ]);
  const ownId = record(site).userid;
  if (!Number.isSafeInteger(ownId) || !Array.isArray(enrolled)) throw new AssignmentRequestError();
  const members = enrolled.map(raw => {
    const { id, fullname, idnumber, email, groups, roles, description, interests, customfields } = record(raw);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof fullname !== "string" ||
        (roles != null && !Array.isArray(roles))) throw new AssignmentRequestError();
    const assigned = (roles ?? []).map((value: unknown) => {
      const { shortname, name, sortorder } = record(value);
      if (typeof shortname !== "string") throw new AssignmentRequestError();
      return { shortName: shortname, name: typeof name === "string" && name || shortname,
        sortOrder: typeof sortorder === "number" ? sortorder : 0 };
    });
    const role = assigned.sort(compareRoles)[0] ?? { shortName: "student", name: "", sortOrder: 0 };
    const person = moodlePersonName(fullname);
    const studentId = (typeof idnumber === "string" && idnumber.trim()) || person.studentId;
    return { id, role, isMe: id === ownId, name: person.name, studentId,
      email: typeof email === "string" ? email.trim() : "", groups: groupNames(groups),
      description: plain(description),
      interests: typeof interests === "string" ? interests.split(",").map(item => item.trim()).filter(Boolean) : [],
      fields: customFields(customfields) };
  });
  return normalizeCourseMembers(members);
}

export function normalizeCourseMembers(members: CourseMember[]): CourseMember[] {
  const normalized = members.map(member => ({ ...member, studentId: member.studentId.trim().toUpperCase() }));
  const collator = new Intl.Collator(undefined, { numeric: true });
  return normalized.sort((a, b) => {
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

export async function fetchMemberProfile(client: AssignmentMoodleClient, courseId: number, memberId: number | undefined,
  previous: () => Promise<MemberProfile | undefined>) {
  if (memberId === undefined) throw new AssignmentRequestError();
  const enrolled = await client.call("core_enrol_get_enrolled_users", {
    courseid: String(courseId), "options[0][name]": "userfields",
    "options[0][value]": "id,email,groups,profileimageurl",
  });
  if (!Array.isArray(enrolled)) throw new AssignmentRequestError();
  const member = record(enrolled.find(user => user.id === memberId));
  const groups = groupNames(member.groups);
  const ownId = record(await client.call("core_webservice_get_site_info")).userid;
  if (typeof ownId !== "number") throw new AssignmentRequestError();
  const courses = async () => {
    if (memberId === ownId) return [];
    const enrollments = (id: number) => client.call("core_enrol_get_users_courses", { userid: String(id), returnusercount: "0" });
    const [own, theirs] = await Promise.all([enrollments(ownId), enrollments(memberId)]);
    if (!Array.isArray(own) || !Array.isArray(theirs)) throw new AssignmentRequestError();
    const ownIds = new Set(own.map(course => record(course).id));
    return theirs.filter(course => ownIds.has(course.id) && course.id !== courseId && typeof course.fullname === "string")
      .map(course => course.fullname as string);
  };
  const [common, picture] = await Promise.all([courses(), client.memberPicture(member.profileimageurl)
    .catch(async error => {
      // An expired token is renewed and the profile read again. Only a token that other reads turn down
      // too counts, so that one bad picture starts no sign-in.
      if (assignmentError(error) === "session-expired") await client.call("core_webservice_get_site_info");
      return (await previous())?.picture;
    })]);
  return { groups, picture, courses: common, email: typeof member.email === "string" ? member.email : "" };
}
