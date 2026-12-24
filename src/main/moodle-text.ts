import { parseFragment } from "parse5";
import { textContent } from "./school/school-forms";
import { moodleOrigin } from "./school/school-http";

/** Moodle's HTML as the text it shows. */
export function plain(value: unknown) {
  return typeof value === "string" ? textContent(parseFragment(value)).trim() : "";
}

export function moodlePersonName(fullName: string) {
  const full = fullName.trim();
  const parts = /^([^@]*)@\s*(.+)$/u.exec(full);
  const reversed = /^(.+?)\s+(\S*\d\S*)@$/u.exec(full);
  return { name: parts?.[2].trim() || reversed?.[1] || full, studentId: parts?.[1].trim() || reversed?.[2] || "" };
}

/** A link to Moodle without the credentials written into it, and served as the browser's session opens it. */
export function moodleLinkUrl(url: URL) {
  // By host, so that a link written over http: loses its token too.
  if (url.hostname === new URL(moodleOrigin).hostname) {
    url.pathname = url.pathname.replace(/^\/webservice\/pluginfile\.php\//, "/pluginfile.php/");
    url.searchParams.delete("token");
    url.searchParams.delete("wstoken");
  }
  return url;
}

/** A saved message's links, which an earlier version may have kept with their credentials. */
export function savedLinks(parts: { text: string; url?: string }[]) {
  return parts.map(part => {
    const parsed = part.url ? URL.parse(part.url) : null;
    if (!parsed) return part;
    const url = moodleLinkUrl(parsed).href;
    // A link with no words of its own shows its address.
    return url === part.url ? part : { text: part.text === part.url ? url : part.text, url };
  });
}
