export interface CourseDownloadProgress {
  courseKey: string;
  url: string;
  percent: number | null;
}

export interface CourseMaterial {
  id: number;
  name: string;
  files?: { name: string; url: string }[];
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
