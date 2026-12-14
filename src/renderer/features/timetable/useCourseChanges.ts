import { useCallback, useEffect, useRef, useState } from "react";
import { penPalMayReadClassTable, type ImportedTimetable, type Timetable } from "../../../shared/timetable";
import type { CourseChanges } from "../../../shared/course-changes";
import { useGlobalRefresh } from "../../global-refresh";
import { useWindowReturn } from "../../window-return";

function roster(table: Timetable) {
  return [table.semester, table.courses.map(course => course.courseNo).sort()];
}

export function useCourseChanges(own?: Timetable, imports?: ImportedTimetable[]) {
  // The teaching term can differ from the open selection term. Watch imports in every term.
  // A pen pal's query numbers are its listed `courseNos` and only while its sharing is live, so
  // both belong to the key: adding, dropping, pausing, revoking or restoring a number re-queries
  // instead of showing the previous feed (or its offline cache) for the new scope.
  const key = own || imports?.length
    ? JSON.stringify([own && roster(own), imports?.flatMap(person => person.terms.map(term => [
      term.semester,
      person.penPal ? penPalMayReadClassTable(person.penPal) : undefined,
      person.penPal
        ? [...term.courseNos ?? term.courses.map(course => course.courseNo)].sort()
        : term.courses.map(course => course.courseNo).sort(),
    ]))]) : undefined;
  const [result, setResult] = useState<{ key: string; feed: CourseChanges }>();
  const latest = useRef(0);
  const refresh = useCallback(async (refreshing = window.tigerDuck.refreshCourseChanges()) => {
    const request = ++latest.current;
    const fresh = await refreshing.catch(() => undefined);
    if (request === latest.current && key) setResult(fresh && { key, feed: fresh });
  }, [key]);
  useEffect(() => {
    if (!key) return;
    const request = ++latest.current;
    async function load() {
      const saved = await window.tigerDuck.getCachedCourseChanges().catch(() => undefined);
      if (request !== latest.current) return;
      if (saved && key) setResult({ key, feed: saved });
      await refresh();
    }
    void load();
    return () => { latest.current++; };
  }, [refresh, key]);
  // Like the Mac app, returning to the window and a global refresh always check the current course list.
  useWindowReturn(useCallback(() => void refresh(), [refresh]));
  useGlobalRefresh(useCallback(({ courseChanges }) => void refresh(courseChanges), [refresh]));
  return result && result.key === key ? result.feed : undefined;
}
