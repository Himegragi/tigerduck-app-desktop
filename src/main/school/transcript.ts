import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { ScoreCourse, ScoreSemester } from "../../shared/score-history";
import { elements, textContent } from "./school-forms";
import { readScoreGradeRows } from "./score-grades";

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

function tableRows(table: Element, skipTableHead = false): Element[][] {
  return [...elements(table)].filter(({ tagName }) => tagName === "tr").flatMap((row) => {
    const parent = row.parentNode;
    if (skipTableHead && parent && "tagName" in parent && parent.tagName === "thead") return [];
    const cells = row.childNodes.flatMap((cell) => "tagName" in cell && (cell.tagName === "td" || cell.tagName === "th")
      ? [cell] : []);
    return cells.length ? [cells] : [];
  });
}

function readCell(cell: Element): string {
  return textContent(cell).trim();
}

const courseTableTitle = "歷年學業成績列表";

function courseRows(table: Element): Element[][] {
  // The portal can put its column labels in the table body. A headerless table starts with a course.
  return tableRows(table, true).filter((cells) => cells.length >= 9 &&
    !(readCell(cells[1]) === "學期" && readCell(cells[2]) === "課號"));
}

export function transcriptCourseRows(html: string): string[][] {
  const table = boxTable(parse(html), courseTableTitle);
  if (!table) throw new Error("Unrecognized school transcript");
  return courseRows(table).map((row) => row.map(readCell));
}

const nonStudentLinks = new Set([
  "登出", "登出系統", "Logout", "Log out", "Sign out",
  "English", "中文", "繁體中文", "簡體中文", "繁體", "簡體",
]);
const creditSummaryLabels = new Set(["已實得學分數", "修習中學分數", "合計"]);

function hasCreditSummary(table: Element): boolean {
  const breakdowns = new Map<string, boolean>();
  for (const row of tableRows(table).slice(1)) {
    const [label, ...values] = row.map(readCell);
    if (values.length < 3 || !creditSummaryLabels.has(label)) continue;
    // The last row for each label supplies its three totals, as in the Mac parser.
    breakdowns.set(label, values.slice(0, 3).map(Number).some((value) => Number.isFinite(value) && value !== 0));
  }
  return [...breakdowns.values()].some(Boolean);
}

function hasOtherTranscriptPart(root: Node): boolean {
  // The Mac service accepts any parsed part of the transcript, including parts the score cards do not display.
  const rankings = boxTable(root, "排名資料");
  if (rankings && tableRows(rankings).slice(1).some((cells) => cells.length >= 7)) return true;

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

// SwiftSoup ranges use UTF-8 bytes, while parse5 uses JavaScript string offsets.
function desktopRowsByOffset(html: string, rows: Element[][]): Map<number, Element[]> {
  const locations = rows.flatMap((row) => {
    const offset = row[0].sourceCodeLocation?.startTag?.startOffset;
    return offset === undefined ? [] : [{ offset, row }];
  }).sort((a, b) => a.offset - b.offset);
  const byOffset = new Map<number, Element[]>();
  let cursor = 0;
  let bytes = 0;
  for (const { offset, row } of locations) {
    bytes += Buffer.byteLength(html.slice(cursor, offset));
    byOffset.set(bytes, row);
    cursor = offset;
  }
  return byOffset;
}

export async function parseScoreHistory(html: string): Promise<ScoreSemester[] | null> {
  const root = parse(html, { sourceCodeLocationInfo: true });
  const table = boxTable(root, courseTableTitle);
  const desktopRows = desktopRowsByOffset(html, table ? courseRows(table) : []);
  const groups = new Map<string, { index: number; course: ScoreCourse }[]>();

  let hasCourseRows = false;
  for (const { sourceOffset, firstRow, details, grade, passed } of await readScoreGradeRows(html)) {
    const desktopRow = sourceOffset === undefined ? undefined : desktopRows.get(sourceOffset);
    // The Mac skips the first table row. Keep the desktop's headerless-table support.
    if (firstRow && !desktopRow) continue;
    hasCourseRows = true;
    const [indexCell, termCell, codeCell, nameCell, creditsCell, , remarkCell] = desktopRow ?? [];
    const [index, term, code, name, credits, remark] = desktopRow
      ? [indexCell, termCell, codeCell, nameCell, creditsCell, remarkCell].map(readCell)
      : details;
    if (!term || !name) continue;
    const courses = groups.get(term) ?? [];
    courses.push({
      index: Number(index) || 0,
      course: {
        code: code.replace(/\s+/g, " "),
        name: name.replace(/\s+/g, " "),
        credits: parseCredits(credits),
        grade,
        passed,
        remark: remark.replace(/\s+/g, " "),
      },
    });
    groups.set(term, courses);
  }
  if (!hasCourseRows && !hasOtherTranscriptPart(root)) return null;

  return [...groups]
    .sort(([a], [b]) => termOrder(b) - termOrder(a) || b.localeCompare(a))
    .map(([term, entries]) => ({
      term,
      courses: entries.sort((a, b) => a.index - b.index).map(({ course }) => course),
    }));
}
