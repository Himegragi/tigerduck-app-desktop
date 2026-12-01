import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { ScoreCourse, ScoreSemester } from "../../shared/score-history";
import { elements, textContent } from "./school-forms";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

function hasClass(element: Element, className: string): boolean {
  return element.attrs.some(({ name, value }) => name === "class" && value.split(/\s+/).includes(className));
}

function boxTable(root: Node, title: string): Element | undefined {
  for (const box of elements(root)) {
    if (box.tagName !== "div" || !hasClass(box, "box")) continue;
    const children = [...elements(box)];
    const heading = children
      .filter((child) => hasClass(child, "box-header"))
      .flatMap((header) => header.childNodes.flatMap((node) => [...elements(node)]))
      .find((child) => child.tagName === "h2");
    if (heading && textContent(heading).includes(title)) {
      return children.find((child) => child.tagName === "table");
    }
  }
}

function tableRows(table: Element, skipTableHead = false): string[][] {
  return [...elements(table)].filter(({ tagName }) => tagName === "tr").flatMap((row) => {
    const parent = row.parentNode;
    if (skipTableHead && parent && "tagName" in parent && parent.tagName === "thead") return [];
    const cells = row.childNodes.flatMap((cell) => "tagName" in cell && (cell.tagName === "td" || cell.tagName === "th")
      ? [textContent(cell).trim()] : []);
    return cells.length ? [cells] : [];
  });
}

const courseTableTitle = "歷年學業成績列表";

function courseRows(table: Element): string[][] {
  // The portal can put its column labels in the table body. A headerless table starts with a course.
  return tableRows(table, true).filter((cells) => cells.length >= 9 &&
    !(cells[1] === "學期" && cells[2] === "課號"));
}

export function transcriptCourseRows(html: string): string[][] {
  const table = boxTable(parse(html), courseTableTitle);
  if (!table) throw new Error("Unrecognized school transcript");
  return courseRows(table);
}

const nonStudentLinks = new Set([
  "登出", "登出系統", "Logout", "Log out", "Sign out",
  "English", "中文", "繁體中文", "簡體中文", "繁體", "簡體",
]);
const creditSummaryLabels = new Set(["已實得學分數", "修習中學分數", "合計"]);

function hasCreditSummary(table: Element): boolean {
  const breakdowns = new Map<string, boolean>();
  for (const [label, ...values] of tableRows(table).slice(1)) {
    if (values.length < 3 || !creditSummaryLabels.has(label)) continue;
    // The last row for each label supplies its three totals, as in the Mac parser.
    breakdowns.set(label, values.slice(0, 3).map(Number).some((value) => Number.isFinite(value) && value !== 0));
  }
  return [...breakdowns.values()].some(Boolean);
}

function hasOtherTranscriptPart(root: Node): boolean {
  // The Mac service accepts any recognized part of the transcript.
  for (const element of elements(root)) {
    if (element.tagName === "ul" && hasClass(element, "navbar-right")) {
      for (const link of elements(element)) {
        if (link.tagName !== "a" || !hasClass(link, "nav-link")) continue;
        const name = textContent(link).trim().replace(/\s+/g, " ");
        if (name && !nonStudentLinks.has(name)) return true;
      }
    }
    if (element.tagName === "div" && hasClass(element, "alert-info") &&
        /期末評量時間\s*\d{4}/.test(textContent(element))) return true;
    if (element.attrs.some(({ name, value }) => name === "id" && value === "DataTables_Table_0_info")) {
      const summary = [...elements(element)].find(({ tagName }) => tagName === "table");
      if (summary && hasCreditSummary(summary)) return true;
    }
  }
  return false;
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

function semesterRankings(rows: string[][]): Map<string, Pick<ScoreSemester, "gpa" | "classRank">> {
  const rankings = new Map<string, Pick<ScoreSemester, "gpa" | "classRank">>();
  for (const [term, rankText, , gpaText] of rows) {
    if (rankings.has(term)) continue;
    const rank = /^\d+$/.test(rankText) ? Number(rankText) : NaN;
    const gpa = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(gpaText) ? Number(gpaText) : NaN;
    rankings.set(term, {
      gpa: Number.isFinite(gpa) ? gpa : null,
      classRank: Number.isSafeInteger(rank) && rank > 0 ? rank : null,
    });
  }
  return rankings;
}

export function parseScoreHistory(html: string): ScoreSemester[] | null {
  const root = parse(html);
  const table = boxTable(root, courseTableTitle);
  const rows = table ? courseRows(table) : [];
  const rankingTable = boxTable(root, "排名資料");
  const rankingRows = rankingTable ? tableRows(rankingTable).slice(1).filter((cells) => cells.length >= 7) : [];
  if (rows.length === 0 && rankingRows.length === 0 && !hasOtherTranscriptPart(root)) return null;
  const rankings = semesterRankings(rankingRows);

  const groups = new Map<string, { index: number; course: ScoreCourse }[]>();
  for (const [index, term, code, name, credits, grade, remark] of rows) {
    if (!term || !name) continue;
    const courses = groups.get(term) ?? [];
    courses.push({
      index: Number(index) || 0,
      course: {
        code: code.replace(/\s+/g, " "),
        name: name.replace(/\s+/g, " "),
        credits: parseCredits(credits),
        grade: grade.replace(/\s+/g, " "),
        remark: remark.replace(/\s+/g, " "),
      },
    });
    groups.set(term, courses);
  }
  return [...groups]
    .sort(([a], [b]) => termOrder(b) - termOrder(a) || b.localeCompare(a))
    .map(([term, entries]) => ({
      term,
      courses: entries.sort((a, b) => a.index - b.index).map(({ course }) => course),
      ...(rankings.get(term) ?? { gpa: null, classRank: null }),
    }));
}
