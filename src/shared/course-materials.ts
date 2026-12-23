export interface CourseDownloadProgress {
  courseKey: string;
  url: string;
  percent: number | null;
}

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
