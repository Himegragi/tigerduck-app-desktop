import { useEffect, useSyncExternalStore } from "react";
import type { AssignmentRefresh } from "../shared/assignments";
import type { CalendarRefreshResult } from "../shared/calendar";
import type { CourseChanges } from "../shared/course-changes";
import type { TimetableRefresh } from "../shared/timetable";
import { refreshAssignments } from "./window-return";

/**
 * The parts of one global refresh. The page on screen shows the parts it needs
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
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Some work, including the Home greeting, can outlast the sync status. Don't offer a new
// refresh while a click would still join the previous one, even after switching pages.
export function useGlobalRefreshRunning() {
  return useSyncExternalStore(subscribe, () => !!running);
}

/**
 * The Mac app's global Refresh (⌘R), for every page that has no refresh of its own: a TigerSync pass
 * (pull, then send the edits waiting on this device), Moodle assignments, the school calendar and the
 * current term's class table, including changes for its courses. School and sync work reports into
 * the sync status. The public Home greeting revalidates even when signed out.
 * A refresh asked for while one runs joins it.
 */
export function refreshEverything(signedIn: boolean) {
  void window.tigerDuck.hurryTransientReads().catch(() => {});
  if (running) return running;
  running = refresh(signedIn).finally(() => {
    running = undefined;
    listeners.forEach(listener => listener());
  });
  listeners.forEach(listener => listener());
  return running;
}

async function refresh(signedIn: boolean) {
  const timetable = signedIn ? window.tigerDuck.refreshTimetable(true) : undefined;
  const parts: GlobalRefresh = {
    courseChanges: timetable
      ? timetable.then(() => window.tigerDuck.refreshCourseChanges())
      : Promise.resolve(undefined),
    ...signedIn && {
      assignments: refreshAssignments(true),
      calendar: window.tigerDuck.refreshCalendar(),
      timetable,
    },
  };
  window.dispatchEvent(new CustomEvent<GlobalRefresh>(refreshEvent, { detail: parts }));
  await Promise.allSettled([
    ...Object.values(parts),
    window.tigerDuck.refreshHomeGreeting(),
    signedIn ? window.tigerDuck.requestTigerSync(true) : undefined,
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
