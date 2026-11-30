export interface CourseMaterial {
  id: number;
  name: string;
  folderFiles?: string[];
}

export interface CourseMaterialSection {
  id: number;
  name: string;
  materials: CourseMaterial[];
}
