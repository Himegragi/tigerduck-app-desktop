import { useEffect } from "react";
import type { AssignmentRefresh } from "../shared/assignments";
import type { CalendarRefreshResult } from "../shared/calendar";
import type { CourseChanges } from "../shared/course-changes";
import type { TimetableRefresh } from "../shared/timetable";
import { refreshAssignments } from "./window-return";

/**
 * The parts of one global refresh, all started together. The page on screen shows the parts it needs
 * from here instead of asking again. The school parts are missing while signed out.
 */
export interface GlobalRefresh {
  assignments?: Promise<AssignmentRefresh>;
  calendar?: Promise<CalendarRefreshResult>;
  timetable?: Promise<TimetableRefresh>;
  courseChanges: Promise<CourseChanges | undefined>;
}

const refreshEvent = "tigerduck:refresh";
let running: Promise<void> | undefined;

/**
 * The Mac app's global Refresh (⌘R), for every page that has no refresh of its own: a TigerSync pass
 * (pull, then send the edits waiting on this device), Moodle assignments, the school calendar and the
 * current term's class table, plus the public course-change feed. Each part reports into the sync
 * status, so the dot spins until the last one ends. A refresh asked for while one runs joins it.
 */
export function refreshEverything(signedIn: boolean) {
  running ??= refresh(signedIn).finally(() => {
    running = undefined;
  });
  return running;
}

async function refresh(signedIn: boolean) {
  const parts: GlobalRefresh = {
    courseChanges: window.tigerDuck.refreshCourseChanges(),
    ...signedIn && {
      assignments: refreshAssignments(),
      calendar: window.tigerDuck.refreshCalendar(),
      timetable: window.tigerDuck.refreshTimetable(),
    },
  };
  window.dispatchEvent(new CustomEvent<GlobalRefresh>(refreshEvent, { detail: parts }));
  await Promise.allSettled([
    ...Object.values(parts),
    signedIn ? window.tigerDuck.requestTigerSync() : undefined,
  ]);
}

/** Runs `onRefresh` with the parts of each global refresh while the calling page is on screen. */
export function useGlobalRefresh(onRefresh: (refresh: GlobalRefresh) => void) {
  useEffect(() => {
    const listener = (event: Event) => onRefresh((event as CustomEvent<GlobalRefresh>).detail);
    window.addEventListener(refreshEvent, listener);
    return () => window.removeEventListener(refreshEvent, listener);
  }, [onRefresh]);
}
