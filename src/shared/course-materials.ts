export interface CourseMaterial {
  id: number;
  name: string;
  files?: { name: string; url: string }[];
  folderFiles?: string[];
}

export interface CourseMaterialSection {
  id: number;
  name: string;
  materials: CourseMaterial[];
}
