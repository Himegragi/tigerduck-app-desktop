import { useCallback, useEffect, useRef, useState } from "react";
import type { ImportedTimetable, Timetable } from "../../../shared/timetable";
import { courseChangeList, type CourseChanges } from "../../../shared/course-changes";
import { useGlobalRefresh } from "../../global-refresh";
import { useWindowReturn } from "../../window-return";

export function useCourseChanges(own?: Timetable, imports?: ImportedTimetable[]) {
  // With only imports the main process chooses the term from the academic calendar.
  const key = own ? JSON.stringify(courseChangeList(own, imports))
    : imports?.length ? JSON.stringify(imports.map(person => person.terms)) : undefined;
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
