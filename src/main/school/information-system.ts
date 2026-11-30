import { parse } from "parse5";
import { informationSystemCategories, type InformationSystemGroup, type InformationSystemLanguage, type InformationSystemLink } from "../../shared/information-system";
import { textContent } from "../timetable/course-selection";
import { attr, elements } from "./school-forms";
import { portalOrigin, SchoolRequestError } from "./school-http";

export function informationSystemPage(language: InformationSystemLanguage) {
  return new URL(language === "en" ? "/EN/student" : "/student", portalOrigin);
}

export function informationSystemLinkUrl(href: unknown, page?: URL) {
  if (typeof href !== "string" || href.length > 8192) return undefined;
  const url = URL.parse(href, page);
  if (!url || url.username || url.password) return undefined;
  if (page && url.protocol === "http:" &&
      (url.hostname === "ntust.edu.tw" || url.hostname.endsWith(".ntust.edu.tw"))) {
    url.protocol = "https:";
  }
  return url.protocol === "https:" ? url : undefined;
}

function openingLink(url: URL): URL {
  if (url.hostname === "www.cc.ntust.edu.tw" &&
      ["/p/412-1050-8352.php", "/p/412-1050-8701.php"].includes(url.pathname)) {
    return new URL("https://software.ntust.edu.tw/websoftware/login.aspx");
  }
  if (url.hostname === "ae.ntust.edu.tw") url.hostname = "ae.cge.ntust.edu.tw";
  return url;
}

function serviceBlock(html: string) {
  for (const element of elements(parse(html))) {
    if (attr(element, "id") === "service") return element;
  }
}

export function hasInformationSystem(html: string) {
  return serviceBlock(html) !== undefined;
}

export function parseInformationSystem(html: string, page: URL): InformationSystemGroup[] {
  const root = serviceBlock(html);
  if (!root) throw new SchoolRequestError();
  return informationSystemCategories.flatMap((category) => {
    const links: InformationSystemLink[] = [];
    for (const group of root.childNodes) {
      if (!("tagName" in group) || attr(group, "id") !== category) continue;
      for (const anchor of elements(group)) {
        if (anchor.tagName !== "a") continue;
        const name = textContent(anchor).replace(/\s+/g, " ").trim();
        const address = informationSystemLinkUrl(attr(anchor, "href"), page);
        if (!name || !address || address.href.split("#", 1)[0] === page.href) continue;
        const url = openingLink(address);
        links.push({
          name,
          url: url.href,
          opens: !(url.hostname === "stuinfosys.ntust.edu.tw" && /^\/sagraduatesserv(?:\/|$)/i.test(url.pathname)),
          campusOnly: ["software.ntust.edu.tw", "ccdoc.ntust.edu.tw"].includes(url.hostname),
        });
      }
    }
    return links.length ? [{ category, links }] : [];
  });
}
