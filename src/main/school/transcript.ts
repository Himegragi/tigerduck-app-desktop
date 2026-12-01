import { html as parse5Html, parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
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

// SwiftSoup Element.text() inserts a space before block elements and line breaks.
const gradeTextBreaks = new Set((
  "html head body frameset script noscript style meta link title frame noframes noembed section nav aside " +
  "hgroup header footer p h1 h2 h3 h4 h5 h6 ul ol pre listing div blockquote hr address figure figcaption " +
  "form fieldset center dir applet marquee ins del s dl dt dd li table caption thead tfoot tbody colgroup " +
  "col tr th td video audio canvas details menu plaintext template article main svg math br"
).split(" "));

const gradePreservesWhitespace = new Set(["pre", "plaintext", "title", "textarea"]);
const tagsThatSkipInitialLineFeed = new Set(["pre", "listing", "textarea"]);
const initialLineFeed = /^(?:[\r\n]|&(?:NewLine;|#(?:0*10(?!\d)|[xX]0*[aA](?![\da-fA-F]))))/;

function gradeElementText(cell: Element, source: string): string {
  let text = "";
  function visit(node: Node, preserveWhitespace: boolean, source: string, scriptingEnabled: boolean) {
    if ("value" in node) {
      let value = node.value;
      if (!preserveWhitespace) {
        value = value.replace(/[ \t\n\f\r\u00a0]+/g, " ");
        if (!text || text.endsWith(" ")) value = value.replace(/^ /, "");
      }
      text += value;
      return;
    }
    if (!("tagName" in node)) return;
    if (gradeTextBreaks.has(node.tagName) && text && !text.endsWith(" ")) text += " ";
    // SwiftSoup stores script and style contents as DataNodes, which Element.text() skips.
    if (node.tagName === "script" || node.tagName === "style") return;
    preserveWhitespace ||= gradePreservesWhitespace.has(node.tagName);
    // SwiftSoup keeps template contents as children. parse5 stores them in a fragment.
    let children = "content" in node ? node.content.childNodes : node.childNodes;
    if (node.namespaceURI === parse5Html.NS.HTML) {
      // parse5 drops the first line feed after these start tags. SwiftSoup keeps it.
      const start = node.sourceCodeLocation?.startTag?.endOffset;
      if (preserveWhitespace && start !== undefined && tagsThatSkipInitialLineFeed.has(node.tagName) &&
          initialLineFeed.test(source.slice(start))) {
        text += "\n";
      }
      // SwiftSoup treats noscript contents as markup. Reparse only inside the grade being read.
      if (scriptingEnabled && node.tagName === "noscript") {
        source = textContent(node);
        scriptingEnabled = false;
        children = parseFragment(cell, source, { scriptingEnabled, sourceCodeLocationInfo: true }).childNodes;
      }
    }
    for (const child of children) visit(child, preserveWhitespace, source, scriptingEnabled);
  }
  visit(cell, false, source, true);
  return text.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, "");
}

const graphemeSegmenter = new Intl.Segmenter();

function cleanGradeText(cell: Element, source: string): string {
  const raw = gradeElementText(cell, source);
  // Swift Character.isWhitespace uses the first scalar of a grapheme, including U+0085 and excluding U+FEFF.
  const words: string[] = [];
  let word = "";
  for (const { segment } of graphemeSegmenter.segment(raw)) {
    if (/^\p{White_Space}/u.test(segment)) {
      if (word) words.push(word);
      word = "";
    } else {
      word += segment;
    }
  }
  if (word) words.push(word);
  return words.join(" ");
}

export function parseScoreHistory(html: string): ScoreSemester[] | null {
  const root = parse(html, { sourceCodeLocationInfo: true });
  const table = boxTable(root, courseTableTitle);
  const rows = table ? courseRows(table) : [];
  if (rows.length === 0 && !hasOtherTranscriptPart(root)) return null;

  const groups = new Map<string, { index: number; course: ScoreCourse }[]>();
  for (const [indexCell, termCell, codeCell, nameCell, creditsCell, gradeCell, remarkCell] of rows) {
    const term = readCell(termCell);
    const name = readCell(nameCell);
    if (!term || !name) continue;
    const courses = groups.get(term) ?? [];
    courses.push({
      index: Number(readCell(indexCell)) || 0,
      course: {
        code: readCell(codeCell).replace(/\s+/g, " "),
        name: name.replace(/\s+/g, " "),
        credits: parseCredits(readCell(creditsCell)),
        grade: cleanGradeText(gradeCell, html),
        remark: readCell(remarkCell).replace(/\s+/g, " "),
      },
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
