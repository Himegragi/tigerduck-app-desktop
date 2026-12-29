import { createHash } from "node:crypto";
import type { CourseMaterial, CourseMaterialSection, MoodleFile } from "../shared/course-materials";
import { syllabusWebsite } from "../shared/course-syllabus";
import { AssignmentMoodleClient, AssignmentRequestError } from "./assignments/assignment-http";
import { moodleLinkUrl, plain, withoutCredentials, withoutCredentialsInText } from "./moodle-text";
import { isRecord } from "./timetable/course-selection";

/**
 * What a download of `address` is kept under, by this version and by those before it, which took only
 * these two parameters out of an address.
 */
export function downloadName(address: string) {
  const url = new URL(address);
  url.username = url.password = url.hash = "";
  url.searchParams.delete("token");
  url.searchParams.delete("wstoken");
  return createHash("sha256").update(url.href).digest("hex").slice(0, 24);
}

/** A file's address without its credentials. `savedAs` keeps a copy downloaded under the written one found. */
function fileAddress(written: string, savedAs = downloadName(written)) {
  const url = new URL(written);
  url.hash = "";
  const { href } = withoutCredentials(url);
  return { url: href, ...(downloadName(href) !== savedAs && { savedAs }) };
}

/** Files as saved by any version, addressed as they are read now. */
export function savedFiles(files: MoodleFile[]) {
  return files.map(file => {
    const address = fileAddress(file.url, file.savedAs);
    return address.url === file.url ? file : { ...file, ...address };
  });
}

/** Materials as saved by any version, addressed as they are read now. */
export function savedMaterials(sections: CourseMaterialSection[]) {
  return sections.map(section => ({
    ...section,
    name: withoutCredentialsInText(section.name),
    materials: section.materials.map(material => ({
      ...material,
      name: withoutCredentialsInText(material.name),
      ...material.folderFiles && { folderFiles: material.folderFiles.map(withoutCredentialsInText) },
      ...material.url && { url: moodleLinkUrl(new URL(material.url)).href },
      ...material.files && { files: savedFiles(material.files) },
    })),
  }));
}

export function moodleFile(value: unknown) {
  if (!isRecord(value) || typeof value.filename !== "string" || typeof value.fileurl !== "string") return [];
  const url = URL.parse(value.fileurl);
  if (!url || !["https:", "http:"].includes(url.protocol)) return [];
  return [{ name: value.filename, ...fileAddress(value.fileurl), ...(typeof value.mimetype === "string" && { mimetype: value.mimetype }),
    // Like Mac, a file Moodle lists no size for counts as empty.
    size: typeof value.filesize === "number" ? value.filesize : 0,
    ...(typeof value.timemodified === "number" && { modified: value.timemodified }) }];
}

function title(value: unknown) {
  return withoutCredentialsInText(plain(value));
}

function material(value: unknown): CourseMaterial[] {
  if (!isRecord(value) || value.uservisible === false || typeof value.id !== "number" ||
      typeof value.instance !== "number" || !Array.isArray(value.contents)) return [];
  const entry = { id: value.id, name: title(value.name) };
  const contents = value.contents.filter(isRecord);
  if (value.modname === "url") {
    const url = syllabusWebsite(contents.find(content => content.type === "url")?.fileurl);
    return url ? [{ ...entry, module: "url", url: moodleLinkUrl(new URL(url)).href }] : [];
  }
  const files = contents.filter(content => content.type === "file").flatMap(moodleFile);
  if (!files.length) return [];
  if (value.modname === "resource") return [{ ...entry, module: "resource", files: files.slice(0, 1) }];
  return value.modname === "folder" ? [{ ...entry, module: "folder", files, folderFiles: files.map(file => withoutCredentialsInText(file.name)) }] : [];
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
