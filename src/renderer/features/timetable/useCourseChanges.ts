import { useEffect, useState } from "react";
import type { CourseChanges } from "../../../shared/course-changes";

export function useCourseChanges(requestNumber: number) {
  const [feed, setFeed] = useState<CourseChanges>();
  useEffect(() => {
    let active = true;
    async function load() {
      const saved = await window.tigerDuck.getCachedCourseChanges().catch(() => undefined);
      if (!active) return;
      if (saved) setFeed(saved);
      const fresh = await window.tigerDuck.refreshCourseChanges().catch(() => undefined);
      if (active && fresh) setFeed(fresh);
    }
    void load();
    return () => { active = false; };
  }, [requestNumber]);
  return feed;
}
