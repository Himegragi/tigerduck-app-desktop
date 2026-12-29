import { bulletinLinkUrl } from "../../shared/bulletin-links";
import type { CourseMaterialSection } from "../../shared/course-materials";
import type { CourseMember, MemberProfile } from "../../shared/course-members";
import type { CourseForum, ForumDiscussion, ForumPost } from "../../shared/course-forums";
import type { AnnouncementSummary, CourseAnnouncement } from "../../shared/course-announcements";
import { isMoodleActivity, type MoodleGradeReport } from "../../shared/moodle-grades";

function row(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function named(v: unknown): v is Record<string, unknown> {
  return row(v) && typeof v.id === "number" && typeof v.name === "string";
}
function files(v: unknown) {
  return Array.isArray(v) && v.every(file => row(file) && typeof file.name === "string" && typeof file.url === "string" &&
    (file.mimetype === undefined || typeof file.mimetype === "string") &&
    (file.size === undefined || typeof file.size === "number") &&
    (file.modified === undefined || typeof file.modified === "number") &&
    (file.savedAs === undefined || typeof file.savedAs === "string" && /^[0-9a-f]{24}$/.test(file.savedAs)));
}
function parts(v: unknown) {
  return v === undefined || Array.isArray(v) && v.every(part => row(part) &&
    typeof part.text === "string" && (part.url === undefined || !!bulletinLinkUrl(part.url)));
}
/** What a post, and the list row that opens its thread, hold besides text. */
function post(v: Record<string, unknown>) {
  return parts(v.parts) && (v.created === undefined || v.created === null || typeof v.created === "number") &&
    (v.attachments === undefined || files(v.attachments));
}
export function isMaterials(v: unknown): v is CourseMaterialSection[] {
  return Array.isArray(v) && v.every(section => named(section) && Array.isArray(section.materials) &&
    section.materials.every(item => named(item) &&
      (item.url === undefined || typeof item.url === "string") &&
      (item.module === undefined || ["url", "resource", "folder"].some(module => module === item.module)) &&
      (item.files === undefined || files(item.files)) &&
      (item.folderFiles === undefined ||
      Array.isArray(item.folderFiles) && item.folderFiles.every(name => typeof name === "string"))));
}
export function isMembers(v: unknown): v is CourseMember[] {
  return Array.isArray(v) && v.every(item => named(item) && typeof item.studentId === "string" &&
    typeof item.isMe === "boolean" && row(item.role) && typeof item.role.shortName === "string" &&
    typeof item.role.name === "string" && typeof item.role.sortOrder === "number" &&
    (item.email === undefined || typeof item.email === "string") &&
    (item.groups === undefined || Array.isArray(item.groups) && item.groups.every(group => typeof group === "string")) &&
    (item.description === undefined || typeof item.description === "string") &&
    (item.interests === undefined || Array.isArray(item.interests) && item.interests.every(name => typeof name === "string")) &&
    (item.fields === undefined || Array.isArray(item.fields) && item.fields.every(field => row(field) &&
      typeof field.name === "string" && typeof field.value === "string")));
}
export function isMemberProfile(v: unknown): v is MemberProfile {
  return row(v) && Array.isArray(v.courses) && v.courses.every(name => typeof name === "string") &&
    (v.picture === undefined || typeof v.picture === "string" && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/u.test(v.picture)) &&
    typeof v.email === "string" && Array.isArray(v.groups) && v.groups.every(group => typeof group === "string");
}
function grade(v: unknown) {
  return named(v) && typeof v.grade === "string" && (v.feedback === undefined || typeof v.feedback === "string") &&
    (v.activity === undefined || isMoodleActivity(v.activity)) && (v.maximum === undefined || typeof v.maximum === "number");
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
    (item.author === undefined || typeof item.author === "string") &&
    (item.modified === undefined || item.modified === null || typeof item.modified === "number") &&
    typeof item.preview === "string" && typeof item.pinned === "boolean" && typeof item.unread === "boolean" && typeof item.replies === "number" && post(item));
}
export function isNewsCount(v: unknown): v is AnnouncementSummary | null {
  return v === null || row(v) && typeof v.count === "number" && typeof v.unread === "number";
}
export function isNews(v: unknown): v is CourseAnnouncement[] {
  return Array.isArray(v) && v.every(item => row(item) && typeof item.id === "number" && typeof item.title === "string" &&
    typeof item.body === "string" && typeof item.author === "string" && typeof item.unread === "number" &&
    (item.replies === undefined || typeof item.replies === "number" && Number.isSafeInteger(item.replies) && item.replies >= 0) &&
    parts(item.parts) &&
    (item.attachments === undefined || files(item.attachments)) &&
    (item.created === null || typeof item.created === "number"));
}

export function isPosts(v: unknown): v is ForumPost[] {
  return Array.isArray(v) && v.every(item => row(item) && typeof item.id === "number" &&
    (item.parentId === null || typeof item.parentId === "number") && typeof item.subject === "string" &&
    typeof item.author === "string" && typeof item.body === "string" && post(item));
}
