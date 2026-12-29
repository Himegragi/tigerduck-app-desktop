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

// By host, as Mac does, so that a link written over http: or with a trailing dot loses its token too.
const isMoodle = (url: URL) => url.hostname.replace(/\.$/, "") === new URL(moodleOrigin).hostname;

/** Whether `written` is `name`, in any case and however often, up to three times, it was percent-encoded. */
function spells(written: string, name: string) {
  for (let decoded = 0; decoded <= 3; decoded++) {
    if (written.toLowerCase() === name) return true;
    written = written.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  return false;
}

/**
 * Takes the credentials written into an address out of `url`, like Mac's `MoodleCredentialScrub.stripped`:
 * user information from any address, and from Moodle's also its tokens. The rest keeps its spelling.
 */
export function withoutCredentials(url: URL) {
  url.username = url.password = "";
  if (!isMoodle(url)) return url;
  const search = withoutCredentialQuery(url.search);
  if (search !== url.search) url.search = search;
  const path = withoutCredentialPath(url.pathname);
  if (path !== url.pathname) url.pathname = path;
  return url;
}

function withoutCredentialQuery(query: string) {
  const parameters = query.slice(1).split("&");
  const kept = parameters.filter(parameter =>
    !["token", "wstoken"].some(name => spells(parameter.split("=")[0], name)));
  if (kept.length === parameters.length) return query;
  return kept.length ? "?" + kept.join("&") : "";
}

function withoutCredentialPath(path: string) {
  const segments = path.split("/");
  for (let index = 0; index < segments.length - 1; index++) {
    if (spells(segments[index], "wstoken")) segments.splice(index--, 2);
    else if (spells(segments[index], "tokenpluginfile.php")) segments.splice(index, 2, "pluginfile.php");
  }
  return segments.join("/");
}

/** Scrub addresses embedded in prose while keeping the spelling and punctuation of the surrounding text. */
export function withoutCredentialsInText(text: string) {
  return text.replace(/https?:\/\/[^\s<>"'`，。！？；：「」『』（）]+/gi, written => {
    let address = written.replace(/[.,;:!?]+$/, "");
    // A closing bracket belongs to the URL only if the URL itself contains its opening bracket.
    while (address.endsWith(")") || address.endsWith("]")) {
      const closing = address.at(-1)!;
      const opening = closing === ")" ? "(" : "[";
      if (address.split(closing).length <= address.split(opening).length) break;
      address = address.slice(0, -1).replace(/[.,;:!?]+$/, "");
    }
    const url = URL.parse(address);
    const parts = /^(https?:\/\/)([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(address);
    if (!url || !parts) return written;
    const [, scheme, authority, path, query = "", hash = ""] = parts;
    const host = authority.slice(authority.lastIndexOf("@") + 1);
    const suffix = hash + written.slice(address.length);
    if (!isMoodle(url)) return scheme + host + path + query + suffix;
    return scheme + host + withoutCredentialPath(path) + withoutCredentialQuery(query) + suffix;
  });
}

/** A link to Moodle without the credentials written into it, and served as the browser's session opens it. */
export function moodleLinkUrl(url: URL) {
  withoutCredentials(url);
  if (isMoodle(url)) url.pathname = url.pathname.replace(/^\/webservice\/pluginfile\.php\//, "/pluginfile.php/");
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
