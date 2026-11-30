import { parseFragment } from "parse5";
import type { CourseMaterial, CourseMaterialSection } from "../shared/course-materials";
import { AssignmentMoodleClient, AssignmentRequestError } from "./assignments/assignment-http";
import { isRecord, textContent } from "./timetable/course-selection";

function title(value: unknown) {
  return typeof value === "string" ? textContent(parseFragment(value)).trim() : "";
}

function material(value: unknown): CourseMaterial[] {
  if (!isRecord(value) || value.uservisible === false || typeof value.id !== "number" ||
      typeof value.instance !== "number" || !Array.isArray(value.contents)) return [];
  const entry = { id: value.id, name: title(value.name) };
  const contents = value.contents.filter(isRecord);
  if (value.modname === "url") {
    const url = contents.find(content => content.type === "url")?.fileurl;
    return typeof url === "string" && URL.canParse(url) &&
      ["https:", "http:"].includes(new URL(url).protocol) ? [entry] : [];
  }
  const files = contents.flatMap(content => {
    if (content.type !== "file" || typeof content.filename !== "string" || typeof content.fileurl !== "string") return [];
    const url = URL.parse(content.fileurl);
    if (!url || !["https:", "http:"].includes(url.protocol)) return [];
    url.username = url.password = url.hash = "";
    url.searchParams.delete("token");
    url.searchParams.delete("wstoken");
    return [{ name: content.filename, url: url.href }];
  });
  if (!files.length) return [];
  if (value.modname === "resource") return [{ ...entry, files: files.slice(0, 1) }];
  return value.modname === "folder" ? [{ ...entry, files, folderFiles: files.map(file => file.name) }] : [];
}

export async function courseMaterials(courseId: number, token: string, schoolOrigin?: string): Promise<CourseMaterialSection[]> {
  const client = new AssignmentMoodleClient(token, schoolOrigin);
  const contents = await client.call("core_course_get_contents", { courseid: String(courseId) });
  if (!Array.isArray(contents)) throw new AssignmentRequestError();
  return contents.flatMap(section => {
    if (!isRecord(section) || section.uservisible === false || typeof section.id !== "number" ||
        !Array.isArray(section.modules)) return [];
    const materials = section.modules.flatMap(material);
    return materials.length ? [{ id: section.id, name: title(section.name), materials }] : [];
  });
}
