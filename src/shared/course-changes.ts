import type { ImportedTimetable, Timetable } from "./timetable";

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
export function courseChangeList(own: Timetable, imports: ImportedTimetable[] = []) {
  const numbers = new Set(own.courses.map(course => course.courseNo));
  for (const person of imports) {
    const current = person.terms.find(term => term.semester === own.semester);
    for (const course of current?.courses ?? []) numbers.add(course.courseNo);
  }
  return { term: own.semester, courses: [...numbers].slice(0, 2000).sort() };
}
