import { parse } from "parse5";
import { elements } from "../school/school-forms";
import { courseNumberPattern, textContent } from "./course-selection";

export function transcriptRoster(html: string, semester: string) {
  for (const box of elements(parse(html))) {
    if (box.tagName !== "div" || !box.attrs.some(({ name, value }) =>
      name === "class" && value.split(/\s+/).includes("box"))) continue;
    const children = [...elements(box)];
    if (!children.some((child) => child.tagName === "h2" && textContent(child).includes("歷年學業成績列表"))) continue;
    const table = children.find((child) => child.tagName === "table");
    if (!table) break;
    const numbers = new Set<string>();
    for (const row of elements(table)) {
      if (row.tagName !== "tr") continue;
      const cells = row.childNodes.flatMap((cell) => "tagName" in cell && cell.tagName === "td"
        ? [textContent(cell).trim()] : []);
      if (cells.length < 9) continue;
      const [, term, code, name, , grade, remark] = cells;
      if (term !== semester || !courseNumberPattern.test(code) || code === "CC1011301" ||
          name === "校定英文能力檢測" || grade.includes("二次退選") || /二次退選|抵免/.test(remark)) continue;
      numbers.add(code);
    }
    return [...numbers];
  }
  throw new Error("Unrecognized school transcript");
}
