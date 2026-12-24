import { parseFragment } from "parse5";
import type { CourseMaterial, CourseMaterialSection } from "../shared/course-materials";
import { syllabusWebsite } from "../shared/course-syllabus";
import { AssignmentMoodleClient, AssignmentRequestError } from "./assignments/assignment-http";
import { textContent } from "./school/school-forms";
import { isRecord } from "./timetable/course-selection";

export function moodleFile(value: unknown) {
  if (!isRecord(value) || typeof value.filename !== "string" || typeof value.fileurl !== "string") return [];
  const url = URL.parse(value.fileurl);
  if (!url || !["https:", "http:"].includes(url.protocol)) return [];
  url.username = url.password = url.hash = "";
  url.searchParams.delete("token");
  url.searchParams.delete("wstoken");
  return [{ name: value.filename, url: url.href, ...(typeof value.mimetype === "string" && { mimetype: value.mimetype }),
    // Like Mac, a file Moodle lists no size for counts as empty.
    size: typeof value.filesize === "number" ? value.filesize : 0,
    ...(typeof value.timemodified === "number" && { modified: value.timemodified }) }];
}

function title(value: unknown) {
  return typeof value === "string" ? textContent(parseFragment(value)).trim() : "";
}

function material(value: unknown): CourseMaterial[] {
  if (!isRecord(value) || value.uservisible === false || typeof value.id !== "number" ||
      typeof value.instance !== "number" || !Array.isArray(value.contents)) return [];
  const entry = { id: value.id, name: title(value.name) };
  const contents = value.contents.filter(isRecord);
  if (value.modname === "url") {
    const url = syllabusWebsite(contents.find(content => content.type === "url")?.fileurl);
    return url ? [{ ...entry, module: "url", url }] : [];
  }
  const files = contents.filter(content => content.type === "file").flatMap(moodleFile);
  if (!files.length) return [];
  if (value.modname === "resource") return [{ ...entry, module: "resource", files: files.slice(0, 1) }];
  return value.modname === "folder" ? [{ ...entry, module: "folder", files, folderFiles: files.map(file => file.name) }] : [];
}

export async function courseMaterials(client: AssignmentMoodleClient, courseId: number): Promise<CourseMaterialSection[]> {
  const contents = await client.call("core_course_get_contents", { courseid: String(courseId) });
  if (!Array.isArray(contents)) throw new AssignmentRequestError();
  return contents.flatMap(section => {
    if (!isRecord(section) || section.uservisible === false || typeof section.id !== "number" ||
        !Array.isArray(section.modules)) return [];
    const materials = section.modules.flatMap(material);
    return materials.length ? [{ id: section.id, name: title(section.name), number: typeof section.section === "number" ? section.section : undefined, materials }] : [];
  });
}
