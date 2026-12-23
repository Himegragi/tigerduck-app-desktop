export interface CourseDownloadProgress {
  courseKey: string;
  url: string;
  percent: number | null;
}

/** Why a course file could not be opened, for the errors Mac tells apart. */
export type CourseFileFailure =
  | { kind: "unreachable" | "invalid-token" | "webservice-disabled" | "site-maintenance" | "invalid-credentials" | "missing-credentials" }
  | { kind: "sign-in-rejected"; reason?: string }
  | { kind: "http-status"; status: number }
  | { kind: "malformed"; detail: string }
  /** The error's own description, as the system words it. */
  | { kind: "local"; message: string };

export interface MoodleFile {
  name: string;
  url: string;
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
