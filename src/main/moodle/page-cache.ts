import type { CourseMaterialSection } from "../../shared/course-materials";
import type { CourseMember, MemberProfile } from "../../shared/course-members";
import type { CourseForum, ForumDiscussion } from "../../shared/course-forums";
import type { AnnouncementSummary, CourseAnnouncement } from "../../shared/course-announcements";
import type { MoodleGradeReport } from "../../shared/moodle-grades";

function row(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function named(v: unknown): v is Record<string, unknown> {
  return row(v) && typeof v.id === "number" && typeof v.name === "string";
}
export function isMaterials(v: unknown): v is CourseMaterialSection[] {
  return Array.isArray(v) && v.every(section => named(section) && Array.isArray(section.materials) &&
    section.materials.every(item => named(item) && (item.folderFiles === undefined ||
      Array.isArray(item.folderFiles) && item.folderFiles.every(name => typeof name === "string"))));
}
export function isMembers(v: unknown): v is CourseMember[] {
  return Array.isArray(v) && v.every(item => named(item) && typeof item.studentId === "string" &&
    typeof item.isMe === "boolean" && row(item.role) && typeof item.role.shortName === "string" &&
    typeof item.role.name === "string" && typeof item.role.sortOrder === "number");
}
export function isMemberProfile(v: unknown): v is MemberProfile {
  return row(v) && Array.isArray(v.courses) && v.courses.every(name => typeof name === "string") &&
    (v.picture === undefined || typeof v.picture === "string" && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/u.test(v.picture)) &&
    typeof v.email === "string" && Array.isArray(v.groups) && v.groups.every(group => typeof group === "string");
}
function grade(v: unknown) {
  return named(v) && typeof v.grade === "string" && (v.maximum === undefined || typeof v.maximum === "number");
}
export function isGrades(v: unknown): v is MoodleGradeReport {
  return row(v) && Array.isArray(v.items) && v.items.every(grade) && (v.total === undefined || grade(v.total));
}
export function isForums(v: unknown): v is CourseForum[] {
  return Array.isArray(v) && v.every(item => named(item) && typeof item.intro === "string" &&
    typeof item.count === "number" && typeof item.unread === "boolean");
}
export function isDiscussions(v: unknown): v is ForumDiscussion[] {
  return Array.isArray(v) && v.every(item => row(item) && typeof item.id === "number" && typeof item.title === "string" &&
    typeof item.preview === "string" && typeof item.pinned === "boolean" && typeof item.unread === "boolean" && typeof item.replies === "number");
}
export function isNewsCount(v: unknown): v is AnnouncementSummary | null {
  return v === null || row(v) && typeof v.count === "number" && typeof v.unread === "number";
}
export function isNews(v: unknown): v is CourseAnnouncement[] {
  return Array.isArray(v) && v.every(item => row(item) && typeof item.id === "number" && typeof item.title === "string" &&
    typeof item.body === "string" && typeof item.author === "string" && typeof item.unread === "number" &&
    (item.created === null || typeof item.created === "number"));
}
