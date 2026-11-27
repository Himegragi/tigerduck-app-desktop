import { useCallback, useEffect, useRef, useState } from "react";
import type { CourseChanges } from "../../../shared/course-changes";
import { useGlobalRefresh } from "../../global-refresh";
import { useWindowReturn } from "../../window-return";

export function useCourseChanges() {
  const [feed, setFeed] = useState<CourseChanges>();
  const latest = useRef(0);
  const refresh = useCallback(async (refreshing = window.tigerDuck.refreshCourseChanges()) => {
    const request = ++latest.current;
    const fresh = await refreshing.catch(() => undefined);
    if (request === latest.current && fresh) setFeed(fresh);
  }, []);
  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await window.tigerDuck.getCachedCourseChanges().catch(() => undefined);
      if (!active) return;
      if (saved) setFeed(saved);
      await refresh();
    }
    void load();
    return () => {
      active = false;
      latest.current++;
    };
  }, [refresh]);
  // Like the Mac app, returning to the window and a global refresh always check the public course-change feed.
  useWindowReturn(useCallback(() => void refresh(), [refresh]));
  useGlobalRefresh(useCallback(({ courseChanges }) => void refresh(courseChanges), [refresh]));
  return feed;
}
