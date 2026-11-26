export interface CourseChange {
  id: number;
  course_no: string;
  kind: string;
  periods?: string[] | null;
  class_days?: string[] | null;
  room?: string | null;
  start?: string | null;
  end?: string | null;
  note_zh?: string | null;
  note_en?: string | null;
}

export interface CourseChanges {
  term: string;
  changes: CourseChange[];
}
