export interface CourseMaterial {
  id: number;
  name: string;
  filename?: string;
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
