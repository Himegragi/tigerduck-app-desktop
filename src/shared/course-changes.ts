import type { ImportedTimetable } from "./timetable";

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

/** Mac's CourseChangeList gives the student's own courses priority at the server limit. */
export function courseChangeList(term: string, own: string[], imports: ImportedTimetable[]) {
  const numbers = new Set(own);
  for (const person of imports) {
    const current = person.terms.find(table => table.semester === term);
    for (const course of current?.courses ?? []) numbers.add(course.courseNo);
  }
  return { term, courses: [...numbers].slice(0, 2000).sort() };
}
