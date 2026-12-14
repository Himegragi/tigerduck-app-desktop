import { penPalMayReadClassTable, type ImportedTimetable } from "./timetable";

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

/**
 * Mac's CourseChangeList gives the student's own courses priority at the server limit, then each
 * drawn table's numbers for the term. A pen pal contributes only while the backend would answer a
 * live class-table read (#226): paused, withdrawn and never-shared tables keep their last read
 * table on screen but leave the query, so their numbers cannot reappear through the cache or a
 * late answer. Their listed `courseNos` carry numbers the school has not described yet.
 */
export function courseChangeList(term: string, own: string[], imports: ImportedTimetable[]) {
  const numbers = new Set(own);
  for (const person of imports) {
    if (person.penPal && !penPalMayReadClassTable(person.penPal)) continue;
    const current = person.terms.find(table => table.semester === term);
    const listed = person.penPal
      ? current?.courseNos ?? current?.courses.map(course => course.courseNo) ?? []
      : current?.courses.map(course => course.courseNo) ?? [];
    for (const courseNo of listed) numbers.add(courseNo);
  }
  return { term, courses: [...numbers].slice(0, 2000).sort() };
}
