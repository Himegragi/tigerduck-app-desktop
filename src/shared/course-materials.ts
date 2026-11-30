export interface CourseMaterial {
  id: number;
  module: "resource" | "folder" | "url";
  name: string;
  folderFiles?: string[];
}

export interface CourseMaterialSection {
  id: number;
  name: string;
  materials: CourseMaterial[];
}
