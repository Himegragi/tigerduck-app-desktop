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

// Mac's address pattern, which also ends where another address starts after punctuation. Full-width
// punctuation can otherwise be part of a path.
const address = /(https?:\/\/(?:(?![，。、！？；：「」『』（）,;|()[\]{}]https?:\/\/)[^\s<>"'])+)/i;
// The host ends before full-width punctuation, so prose written against it is not read as its name.
const origin = /^(https?:\/\/)(?:[^/?#，。、！？；：「」『』（）]*@)?([^/?#，。、！？；：「」『』（）]*)/i;

/** A name as written or percent-encoded, up to three times, in either case. */
const spelled = (name: string) => [...name].map(letter => {
  const codes = [letter, letter.toUpperCase()].map(form => form.charCodeAt(0).toString(16));
  return `(?:${letter === "." ? "\\." : letter}|%(?:25){0,2}(?:${codes.join("|")}))`;
}).join("");
const token = `(?:${spelled("ws")})?${spelled("token")}`;
/** A credential as Moodle makes one, so that whatever is written against it stays. */
const credential = String.raw`(?:[\w-]|%[\da-f]{2})+`;

// The rules of Mac's `MoodleCredentialScrub.strippedText`.
const textRules = ([
  [`/${spelled("tokenpluginfile.php")}/${credential}`, "/pluginfile.php"],
  [`/${spelled("wstoken")}/${credential}`, ""],
  [`(?:&amp;|&)${token}=${credential}`, ""],
  [String.raw`\?${token}=${credential}(?:&amp;|&)`, "?"],
  [String.raw`\?${token}=${credential}`, ""],
] as const).map(([pattern, instead]) => [new RegExp(pattern, "gi"), instead] as const);

const withoutWrittenCredentials = (text: string) =>
  textRules.reduce((result, [pattern, instead]) => result.replace(pattern, instead), text);

/**
 * Scrub addresses embedded in prose while keeping the spelling and punctuation of the surrounding text.
 * Like Mac's `strippedTextKeepingOtherSites`, only an http(s) address of another site keeps its tokens.
 */
export function withoutCredentialsInText(text: string) {
  // The odd parts are the addresses.
  return text.split(address).map((part, index) => {
    if (index % 2 === 0) return withoutWrittenCredentials(part);
    const [written, scheme, host] = origin.exec(part)!;
    const link = scheme + host + part.slice(written.length);
    const url = URL.parse(scheme + host);
    return url && !isMoodle(url) ? link : withoutWrittenCredentials(link);
  }).join("");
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
