import { courseOverrideKey, type CourseOverrides } from "../../shared/course-overrides";
import { assignCourseColors, coursePalette } from "../../shared/course-palette";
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

// TigerDuckTheme.moodleCourseColors after Mac applies its readable contrast adjustment.
const moodleColors = [
  "#569e9e", "#5e96cf", "#8f88e0", "#8f9395", "#00a685",
  "#0984e3", "#8b9498", "#af8c4c", "#e16c96", "#6c5ce7",
];

export function resetCourseColors({ courses, semester }: CachedTimetable["data"], ids: Record<string, number>) {
  const palette = [...coursePalette];
  for (let i = palette.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [palette[i], palette[j]] = [palette[j], palette[i]];
  }
  const known: Record<string, string> = {};
  for (const { courseNo } of courses) {
    const id = ids[semester + courseNo];
    if (id) known[courseNo] = moodleColors[id % moodleColors.length];
  }
  return assignCourseColors(courses, known, [], palette);
}

export async function colorTimetable(snapshot: CachedTimetable, owner: string, isCurrent: () => boolean,
  cache: LocalCache<SavedColors>, overrides: CourseOverrides) {
  let courseColors: Record<string, string> | undefined;
  await cache.update(previous => {
    if (!isCurrent()) return undefined;
    const saved = { ...(previous?.owner === owner ? previous.colors : {}) };
    for (const { courseNo } of snapshot.data.courses) {
      const reset = overrides[courseOverrideKey(snapshot.data.semester, courseNo)]?.reassignedColor;
      if (reset) saved[courseNo] = reset;
    }
    const reserved = Object.values(overrides).flatMap(course => course.color?.value ? [course.color.value.toLowerCase()] : []);
    courseColors = assignCourseColors(snapshot.data.courses, saved, reserved);
    return snapshot.data.courses.some(course => !saved[course.courseNo]) ? { owner, colors: courseColors } : undefined;
  });
  return isCurrent() ? { ...snapshot, courseColors } : undefined;
}
