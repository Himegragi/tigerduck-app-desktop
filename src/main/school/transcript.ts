import { parse } from "parse5";
import type { ScoreCourse, ScoreSemester } from "../../shared/score-history";
import { elements, textContent } from "./school-forms";

export function transcriptCourseRows(html: string): string[][] {
  for (const box of elements(parse(html))) {
    if (box.tagName !== "div" || !box.attrs.some(({ name, value }) =>
      name === "class" && value.split(/\s+/).includes("box"))) continue;
    const children = [...elements(box)];
    if (!children.some((child) => child.tagName === "h2" && textContent(child).includes("歷年學業成績列表"))) continue;
    const table = children.find((child) => child.tagName === "table");
    if (!table) break;
    return [...elements(table)].filter(({ tagName }) => tagName === "tr").flatMap((row) => {
      const parent = row.parentNode;
      if (parent && "tagName" in parent && parent.tagName === "thead") return [];
      const cells = row.childNodes.flatMap((cell) => "tagName" in cell && (cell.tagName === "td" || cell.tagName === "th")
        ? [textContent(cell).trim()] : []);
      // The portal can put its column labels in the table body. A headerless table starts with a course.
      if (cells[1] === "學期" && cells[2] === "課號") return [];
      return cells.length >= 9 ? [cells] : [];
    });
  }
  throw new Error("Unrecognized school transcript");
}

// NTUST wraps credit values to indicate how they count, including fractional credits.
const creditWrappers = new Set(["", "[]", "<>", "#", "()"]);

function parseCredits(raw: string): number | null {
  const match = /^([[<#(]?)\s*(\d+(?:\.\d+)?)\s*([\]>)]?)$/.exec(raw);
  if (!match || !creditWrappers.has(match[1] + match[3])) return null;
  const credits = Number(match[2]);
  return Number.isFinite(credits) ? credits : null;
}

function termOrder(code: string): number {
  const match = /^(\d+)\s*([12H])$/i.exec(code);
  if (!match) return -1;
  return Number(match[1]) * 3 + "12H".indexOf(match[2].toUpperCase());
}

export function parseScoreHistory(html: string): ScoreSemester[] {
  const groups = new Map<string, { index: number; course: ScoreCourse }[]>();
  for (const [index, term, , name, credits, grade] of transcriptCourseRows(html)) {
    if (!term || !name) continue;
    const courses = groups.get(term) ?? [];
    courses.push({
      index: Number(index) || 0,
      course: { name: name.replace(/\s+/g, " "), credits: parseCredits(credits), grade: grade.replace(/\s+/g, " ") },
    });
    groups.set(term, courses);
  }
  return [...groups]
    .sort(([a], [b]) => termOrder(b) - termOrder(a) || b.localeCompare(a))
    .map(([term, entries]) => ({
      term,
      courses: entries.sort((a, b) => a.index - b.index).map(({ course }) => course),
    }));
}
