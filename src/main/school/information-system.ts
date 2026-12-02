import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { informationSystemCategories, type InformationSystemGroup, type InformationSystemLanguage, type InformationSystemLink } from "../../shared/information-system";
import { isRecord } from "../timetable/course-selection";
import { attr, elements, findLoginForm, readSchoolPage, textContent } from "./school-forms";
import { portalOrigin, type SchoolPage, SchoolRequestError } from "./school-http";

export function informationSystemPage(language: InformationSystemLanguage) {
  return new URL(language === "en" ? "/EN/student" : "/student", portalOrigin);
}

export function isInformationSystemDirectory(value: unknown): value is InformationSystemGroup[] {
  return Array.isArray(value) && value.length > 0 && value.every(group =>
    isRecord(group) && informationSystemCategories.some(category => category === group.category) &&
    Array.isArray(group.links) && group.links.length > 0 && group.links.every(link =>
      isRecord(link) && typeof link.name === "string" && link.name.length > 0 &&
      typeof link.url === "string" && informationSystemLinkUrl(link.url)?.href === link.url));
}

export function informationSystemLinkUrl(href: unknown, page?: URL) {
  if (typeof href !== "string" || !href.trim() || href.length > 8192) return undefined;
  const url = URL.parse(href, page);
  if (!url || url.username || url.password) return undefined;
  if (url.protocol === "http:" &&
      (url.hostname === "ntust.edu.tw" || url.hostname.endsWith(".ntust.edu.tw"))) {
    url.protocol = "https:";
  }
  return url.protocol === "https:" ? url : undefined;
}

function serviceBlock(document: DefaultTreeAdapterTypes.Document) {
  for (const element of elements(document)) {
    if (attr(element, "id") === "service") return element;
  }
}

export function parseInformationSystem({ html, url: page }: SchoolPage, retried: boolean): InformationSystemGroup[] | undefined {
  const document = parse(html);
  if (findLoginForm(readSchoolPage(document).forms)) return;
  const root = serviceBlock(document);
  const pageAddress = page.href.split("#", 1)[0];
  const groups = informationSystemCategories.flatMap((category) => {
    const links: InformationSystemLink[] = [];
    for (const group of root?.childNodes ?? []) {
      if (!("tagName" in group) || attr(group, "id") !== category) continue;
      for (const anchor of elements(group)) {
        if (anchor.tagName !== "a") continue;
        const name = textContent(anchor).replace(/\s+/g, " ").trim();
        const address = informationSystemLinkUrl(attr(anchor, "href"), page);
        if (!name || !address || address.href.split("#", 1)[0] === pageAddress) continue;
        links.push({ name, url: address.href });
      }
    }
    return links.length ? [{ category, links }] : [];
  });
  if (groups.length) return groups;
  // Give an unrecognized landing one chance to recover through SSO.
  if (retried) throw new SchoolRequestError();
}
