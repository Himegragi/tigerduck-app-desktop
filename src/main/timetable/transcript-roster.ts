import { courseNumberPattern } from "./course-selection";

export function transcriptRoster(rows: string[][], semester: string) {
  const numbers = new Set<string>();
  for (const [, term, code, name, , grade, remark] of rows) {
    if (term !== semester || !courseNumberPattern.test(code) || code === "CC1011301" ||
        name === "校定英文能力檢測" || grade.includes("二次退選") || /二次退選|抵免/.test(remark)) continue;
    numbers.add(code);
  }
  return [...numbers];
}
