import type { TimetableCourse } from "./timetable";

// TigerDuckTheme.coursePaletteHexes, in the same order as the Mac app.
export const coursePalette = [
  "#ff6b6b", "#4ecdc4", "#45b7d1", "#f39c12", "#dda0dd", "#2ecc71", "#e74c3c", "#3498db",
  "#f7dc6f", "#9b59b6", "#1abc9c", "#e67e22", "#85c1e9", "#d35400", "#27ae60", "#c0392b",
  "#8e44ad", "#16a085", "#f1c40f", "#2980b9",
];

function unusedColor(courseNo: string, used: Set<string>, palette: readonly string[]) {
  let hash = 0;
  for (const char of courseNo) hash = (hash * 31 + char.charCodeAt(0)) & 0x7fffffff;
  for (let i = 0; i < palette.length; i++) {
    const color = palette[(hash + i) % palette.length];
    if (!used.has(color)) return color;
  }
  // Mac extends an exhausted palette with a deterministic unused RGB value.
  let state = 2166136261;
  for (const char of courseNo) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  for (;;) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const color = "#" + (state >>> 8).toString(16).padStart(6, "0");
    if (!used.has(color)) return color;
  }
}

export function assignCourseColors(courses: TimetableCourse[], saved: Record<string, string> = {}, reserved: string[] = [], palette = coursePalette) {
  const colors = { ...saved };
  const used = new Set([...Object.values(colors), ...reserved]);
  for (const courseNo of courses.map(course => course.courseNo).sort()) {
    if (colors[courseNo]) continue;
    colors[courseNo] = unusedColor(courseNo, used, palette);
    used.add(colors[courseNo]);
  }
  return colors;
}
