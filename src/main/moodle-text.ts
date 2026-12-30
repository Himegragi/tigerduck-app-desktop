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

// Full-width punctuation can be part of a path, but never of a host name.
const authority = /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/)?([^/?#，。、！？；：「」『』（）]*)/i;

// Where another address may begin inside unbroken text: at a scheme, at a host name before a path,
// or at Moodle's host name. `….php/` is a file of Moodle's, not a host.
const addressStart = new RegExp(String.raw`[a-z][a-z0-9+.-]*://|(?://)?(?:[a-z0-9-]+\.)+(?!php/)[a-z]{2,}\.?(?::\d+)?(?=/)|` +
  String.raw`(?://)?${new URL(moodleOrigin).hostname.replaceAll(".", "\\.")}(?![\w-]|\.\w)`, "gi");

/** Whether `found` begins an address of its own, after `before` and as part of `current`. */
function startsAddress(found: string, before: string, current: string, inAddress: boolean) {
  const scheme = found.includes("://");
  if (!inAddress) return scheme || !before || /(\P{ASCII}|[,;:|([{])$/u.test(before);
  // An address's own query or path can hold another one.
  if (!/\P{ASCII}[([{]*$/u.test(before) && (current.includes("?") || !/[,;|()[\]{}]$/.test(before))) return false;
  // A dotted folder name in a path also reads as a host, so another site needs a query before it.
  return scheme || current.includes("?") || isMoodle(new URL("http://" + authority.exec(found)![1]));
}

/** A credential as Moodle makes one, so that whatever is written against it stays. */
const credential = String.raw`(?:[\w-]|%[\da-f]{2})+`;

/** Takes Moodle's tokens out of text in place, by the rules of Mac's `MoodleCredentialScrub.strippedText`. */
function withoutWrittenCredentials(text: string) {
  const segments = text.split("/");
  for (let index = 1; index < segments.length - 1; index++) {
    const accessKey = spells(segments[index], "tokenpluginfile.php");
    if (!accessKey && !spells(segments[index], "wstoken")) continue;
    const rest = segments[index + 1].replace(new RegExp("^" + credential, "i"), "");
    if (rest === segments[index + 1]) continue;
    if (accessKey) segments.splice(index, 2, "pluginfile.php" + rest);
    else {
      segments.splice(index--, 2);
      segments[index] += rest;
    }
  }
  const without = (from: string, pattern: string, instead: string) =>
    from.replace(new RegExp(pattern, "gi"), (found, name: string) =>
      spells(name, "token") || spells(name, "wstoken") ? instead : found);
  const parameter = String.raw`([^?&=#/]+)=` + credential;
  let result = without(segments.join("/"), "(?:&amp;|&)" + parameter, "");
  result = without(result, String.raw`\?` + parameter + "(?:&amp;|&)", "?");
  return without(result, String.raw`\?` + parameter, "");
}

/**
 * Scrub addresses embedded in prose while keeping the spelling and punctuation of the surrounding text.
 * As on Mac, full-width punctuation does not end an address, and one without a scheme or a host is
 * scrubbed too. Only another site's address keeps its tokens.
 */
export function withoutCredentialsInText(text: string) {
  return text.replace(/[^\s<>"'`]+/g, run => {
    let result = "", from = 0, inAddress = false, otherSite = false;
    const scrubbed = (end: number) => {
      const part = run.slice(from, end).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#，。、！？；：「」『』（）]*@/i, "$1");
      return otherSite ? part : withoutWrittenCredentials(part);
    };
    for (const { 0: found, index } of run.matchAll(addressStart)) {
      if (!startsAddress(found, run.slice(0, index), run.slice(from, index), inAddress)) continue;
      result += scrubbed(index);
      from = index;
      inAddress = true;
      const url = URL.parse("http://" + authority.exec(run.slice(index))![1]);
      otherSite = !url || !isMoodle(url);
    }
    return result + scrubbed(run.length);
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
