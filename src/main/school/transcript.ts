import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { ScoreCourse, ScoreHistoryData, ScoreRankingStats, ScoreSemester, ScoreSemesterRanking } from "../../shared/score-history";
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

const failedGrades = new Set(["不通過", "未通過", "FAIL", "FAILED"]);
const creditWrappers = new Set(["", "[]", "<>", "#", "()"]);
const termSegmenter = new Intl.Segmenter();

function scoreText(value: string): string {
  return value.replace(/\s+/g, " ");
}

function parseCredits(raw: string): number | null {
  // NTUST uses credit markers such as [0.5] to indicate how credits count.
  const match = /^([[<#(]?)\s*(\d+(?:\.\d+)?)\s*([\]>)]?)$/.exec(raw);
  return match && creditWrappers.has(match[1] + match[3]) ? Number(match[2]) : null;
}

function courseIndex(raw: string): bigint {
  return /^[+-]?\d+$/.test(raw) ? BigInt(raw) : 0n;
}

function termOrder(term: string): bigint | undefined {
  const match = /^([+-]?\d+)\s*([12Hh])$/.exec(term);
  return match ? BigInt(match[1]) * 3n + BigInt("12H".indexOf(match[2].toUpperCase())) : undefined;
}

function compareTerms(a: string, b: string): number {
  const left = termOrder(a);
  const right = termOrder(b);
  if (left === right) return a === b ? 0 : a < b ? 1 : -1;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  return left < right ? 1 : -1;
}

function headingParts(term: string): ScoreSemester["headingParts"] {
  const parts = Array.from(termSegmenter.segment(term), ({ segment }) => segment);
  if (parts.length === 4) return { year: parts.slice(0, 3).join(""), season: parts[3] };
}

function parseRank(text: string): number | null {
  const rank = /^\d+$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(rank) && rank > 0 ? rank : null;
}

function rankingStats(classRank: string, deptRank: string, gpaText: string): ScoreRankingStats {
  const gpa = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(gpaText) ? Number(gpaText) : NaN;
  return {
    gpa: Number.isFinite(gpa) ? gpa : null,
    classRank: parseRank(classRank),
    deptRank: parseRank(deptRank),
  };
}

function semesterRankings(rows: string[][]): Map<string, ScoreSemesterRanking> {
  const rankings = new Map<string, ScoreSemesterRanking>();
  for (const [rawTerm, classRank, deptRank, gpa, cumulativeClassRank, cumulativeDeptRank, cumulativeGpa] of rows) {
    const term = scoreText(rawTerm);
    const key = term.normalize();
    if (!term || rankings.has(key)) continue;
    rankings.set(key, {
      term,
      headingParts: headingParts(term),
      ...rankingStats(classRank, deptRank, gpa),
      cumulative: rankingStats(cumulativeClassRank, cumulativeDeptRank, cumulativeGpa),
    });
  }
  return rankings;
}

export function parseScoreHistory(html: string): ScoreHistoryData | null {
  const root = parse(html);
  const table = boxTable(root, courseTableTitle);
  const rows = table ? courseRows(table) : [];
  const rankingTable = boxTable(root, "排名資料");
  const rankingRows = rankingTable ? tableRows(rankingTable).slice(1).filter((cells) => cells.length >= 7) : [];
  if (rows.length === 0 && rankingRows.length === 0 && !hasOtherTranscriptPart(root)) return null;
  const rankings = semesterRankings(rankingRows);

  const groups = new Map<string, { term: string; courses: { index: bigint; course: ScoreCourse }[] }>();
  for (const [index, rawTerm, code, name, credits, rawGrade, remark] of rows) {
    const term = scoreText(rawTerm);
    const key = term.normalize();
    const group = groups.get(key) ?? { term, courses: [] };
    const grade = scoreText(rawGrade);
    group.courses.push({
      index: courseIndex(index),
      course: {
        code: scoreText(code),
        name: scoreText(name),
        credits: parseCredits(credits),
        grade,
        passed: !failedGrades.has(grade.toUpperCase()),
        remark: scoreText(remark),
      },
    });
    groups.set(key, group);
  }

  const semesters = [...groups.values()]
    .sort((a, b) => compareTerms(a.term, b.term))
    .map(({ term, courses }) => ({
      ...(rankings.get(term.normalize()) ?? { gpa: null, classRank: null }),
      term,
      headingParts: headingParts(term),
      courses: courses.sort((a, b) => a.index < b.index ? -1 : Number(a.index > b.index))
        .map(({ course }) => course),
    }));
  return { semesters, rankings: [...rankings.values()].sort((a, b) => compareTerms(b.term, a.term)) };
}
