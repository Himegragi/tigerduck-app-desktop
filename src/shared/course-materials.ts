import type { MoodleFailure } from "./moodle-failure";

export interface CourseDownloadProgress {
  courseKey: string;
  url: string;
  percent: number | null;
  /** Set once the download has failed; `null` is a failure with no wording of its own. */
  failure?: MoodleFailure | null;
}

export interface MoodleFile {
  name: string;
  url: string;
  /** The type Moodle lists for the file. Caches saved by earlier versions have none. */
  mimetype?: string;
  /** In bytes, and in Unix seconds. Caches saved by earlier versions have neither. */
  size?: number;
  modified?: number;
  /** What a download is kept under, when an earlier address of the file named it otherwise. */
  savedAs?: string;
}

export interface CourseMaterial {
  id: number;
  name: string;
  files?: MoodleFile[];
  module?: "resource" | "folder" | "url";
  url?: string;
  folderFiles?: string[];
}

export interface CourseMaterialSection {
  id: number;
  name: string;
  number?: number;
  materials: CourseMaterial[];
}

export interface CourseMaterialsPage {
  sections: CourseMaterialSection[];
  weeklyStart?: number; // Moodle course start, in Unix seconds, for weekly-format courses.
}
