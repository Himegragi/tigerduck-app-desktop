import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { taipeiDate, type CalendarEvent, type CalendarRefreshError } from "../../shared/calendar";
import { isCalendarDate, parseSchoolEvents } from "./school-events";

const backendOrigin = "https://api.tigerduck.app";
const browserUserAgent = "Mozilla/5.0 AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
const redirects = new Set([301, 302, 303, 307, 308]);

class CalendarConnectionError extends Error {}

async function responseText(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing calendar response body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read().catch(() => { throw new CalendarConnectionError(); });
      if (chunk.done) return text + decoder.decode();
      size += chunk.value.byteLength;
      if (size > limit) throw new Error("Calendar response is too large");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function isSchoolUrl(url: URL) {
  return url.protocol === "https:" && !url.port && !url.username && !url.password &&
    url.hostname.endsWith(".ntust.edu.tw");
}

function textOf(node: DefaultTreeAdapterTypes.ChildNode): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textOf).join("") : "";
}

function findCalendarFile(html: string, page: URL, year: number) {
  let file: URL | undefined;
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [...parse(html).childNodes];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ("childNodes" in node) nodes.push(...node.childNodes);
    if (!("tagName" in node) || node.tagName !== "a") continue;
    const href = node.attrs.find((attribute) => attribute.name === "href")?.value;
    if (!href || Number(textOf(node).match(/\d{3}/)?.[0]) !== year) continue;
    const url = URL.parse(href, page);
    if (url && isSchoolUrl(url) && url.pathname.toLowerCase().endsWith(".ics")) {
      if (file && file.href !== url.href) throw new Error("Ambiguous school calendar link");
      file = url;
    }
  }
  if (!file) throw new Error("Missing school calendar link");
  return file;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid academic calendar");
  }
  return value as Record<string, unknown>;
}

function parseAcademicCalendar(value: unknown): CalendarEvent[] {
  const { holidays, semesters } = record(value);
  if (!Array.isArray(holidays) || !Array.isArray(semesters)) throw new Error("Invalid academic calendar");
  const holidayEvents: CalendarEvent[] = holidays.map((item: unknown) => {
    const { id, name_zh, name_en, start, end } = record(item);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof name_zh !== "string" ||
        typeof name_en !== "string" || !isCalendarDate(start) || !isCalendarDate(end) || end < start) {
      throw new Error("Invalid holiday");
    }
    return { source: "holiday", id: `holiday:${id}`, start, end, nameZh: name_zh, nameEn: name_en };
  });
  const termEvents: CalendarEvent[] = semesters.flatMap((item: unknown) => {
    const { code, start, end } = record(item);
    if (typeof code !== "string" || !isCalendarDate(start) || !isCalendarDate(end) || end < start) {
      throw new Error("Invalid semester");
    }
    return (["start", "end"] as const).map((boundary): CalendarEvent => {
      const day = boundary === "start" ? start : end;
      const term = code.replace(/^(\d+)\s*([12H])$/i, "$1-$2");
      return { source: "semester", id: `semester:${code}:${boundary}`, start: day, end: day, term, boundary };
    });
  });
  return [...holidayEvents, ...termEvents];
}

export class CalendarClient {
  constructor(private readonly endpoints: { backend?: string; school?: string }) {}

  async fetchEvents(): Promise<
    { ok: true; events: CalendarEvent[] } | { ok: false; error: CalendarRefreshError }
  > {
    try {
      const [school, academic] = await Promise.all([this.schoolEvents(), this.academicEvents()]);
      return { ok: true, events: [...school, ...academic] };
    } catch (error) {
      return { ok: false, error: error instanceof CalendarConnectionError ? "offline" : "unavailable" };
    }
  }

  private async schoolEvents() {
    const signal = AbortSignal.timeout(12_000);
    const link = new URL("/links/ntust-calendar", backendOrigin);
    const redirect = await this.request(link, this.endpoints.backend, signal);
    const location = redirect.headers.get("location");
    await redirect.body?.cancel().catch(() => {});
    if (!location || !redirects.has(redirect.status)) throw new Error("Missing calendar redirect");

    const [page, html] = await this.schoolDocument(new URL(location, link), signal, 512 * 1024);
    const [year, month] = taipeiDate(new Date()).split("-").map(Number);
    const file = findCalendarFile(html, page, year - (month >= 8 ? 1911 : 1912));
    const [, ics] = await this.schoolDocument(file, signal, 8 * 1024 * 1024);
    return parseSchoolEvents(ics);
  }

  private async academicEvents() {
    const url = new URL("/v4/calendar/semesters", backendOrigin);
    const response = await this.request(url, this.endpoints.backend, AbortSignal.timeout(12_000));
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      throw new Error("Academic calendar request failed");
    }
    return parseAcademicCalendar(JSON.parse(await responseText(response, 512 * 1024)));
  }

  private async schoolDocument(start: URL, signal: AbortSignal, maxBytes: number): Promise<[URL, string]> {
    let url = start;
    for (let hop = 0; hop <= 3 && isSchoolUrl(url); hop += 1) {
      const response = await this.request(url, this.endpoints.school, signal);
      if (response.status === 200) return [url, await responseText(response, maxBytes)];
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location || !redirects.has(response.status)) break;
      url = new URL(location, url);
    }
    throw new Error("School calendar request failed");
  }

  private request(url: URL, testOrigin: string | undefined, signal: AbortSignal) {
    const target = testOrigin ? new URL(testOrigin) : url;
    if (testOrigin) {
      target.pathname = url.pathname;
      target.search = url.search;
    }
    return fetch(target, { headers: { "user-agent": browserUserAgent }, redirect: "manual", signal })
      .catch(() => { throw new CalendarConnectionError(); });
  }
}
