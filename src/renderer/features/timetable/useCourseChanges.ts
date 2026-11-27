import { useCallback, useEffect, useRef, useState } from "react";
import type { CourseChanges } from "../../../shared/course-changes";
import { useWindowReturn } from "../../window-return";

export function useCourseChanges(requestNumber: number) {
  const [feed, setFeed] = useState<CourseChanges>();
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    const fresh = await window.tigerDuck.refreshCourseChanges().catch(() => undefined);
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
  }, [requestNumber, refresh]);
  // Like the Mac app, returning to the window always checks the public course-change feed.
  useWindowReturn(useCallback(() => void refresh(), [refresh]));
  return feed;
}
