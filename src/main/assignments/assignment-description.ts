import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

const hidden = new Set(["script", "style", "template", "iframe", "object", "svg", "math"]);
const blocks = new Set(["p", "div", "li", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "tr"]);

export function assignmentDescription(intro: unknown, format: unknown): string {
  if (typeof intro !== "string") return "";
  if (format === 2 || format === 4) return intro.trim();

  const text: string[] = [];
  function visit(node: DefaultTreeAdapterTypes.ChildNode) {
    if (node.nodeName === "#text" && "value" in node) {
      text.push(node.value.replace(/\s+/g, " "));
    } else if ("tagName" in node && !hidden.has(node.tagName)) {
      const block = blocks.has(node.tagName);
      if (block || node.tagName === "br") text.push("\n");
      if (node.tagName === "li") text.push("• ");
      node.childNodes.forEach(visit);
      if (block) text.push("\n");
    }
  }
  parseFragment(intro).childNodes.forEach(visit);
  return text.join("").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
