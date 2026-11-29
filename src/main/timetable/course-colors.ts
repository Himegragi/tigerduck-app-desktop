import { assignCourseColors } from "../../shared/course-palette";
import type { CachedTimetable } from "../../shared/timetable";
import type { LocalCache } from "../local-cache";
import { courseNumberPattern, isRecord } from "./course-selection";
import { isCourseColor } from "./course-overrides";

interface SavedColors {
  owner: string;
  colors: Record<string, string>;
}

export function isSavedColors(value: unknown): value is SavedColors {
  return isRecord(value) && typeof value.owner === "string" && isRecord(value.colors) &&
    Object.entries(value.colors).every(([key, color]) => courseNumberPattern.test(key) && typeof color === "string" && isCourseColor(color));
}

export async function colorTimetable(snapshot: CachedTimetable, owner: string, isCurrent: () => boolean,
  cache: LocalCache<SavedColors>, reserved: string[]) {
  let courseColors: Record<string, string> | undefined;
  await cache.update(previous => {
    if (!isCurrent()) return undefined;
    const saved = previous?.owner === owner ? previous.colors : {};
    courseColors = assignCourseColors(snapshot.data.courses, saved, reserved);
    return snapshot.data.courses.some(course => !saved[course.courseNo]) ? { owner, colors: courseColors } : undefined;
  });
  return isCurrent() ? { ...snapshot, courseColors } : undefined;
}
