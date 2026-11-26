import { join } from "node:path";
import { LocalCache } from "../local-cache";
import { type CourseQuery, isRecord, isSemester } from "./course-selection";

const backendOrigin = "https://api.tigerduck.app";
const academicCalendarMaxAge = 24 * 60 * 60 * 1_000;
const taipeiCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
});

interface TeachingTerm {
  code: string;
  start: string;
}

function isTeachingTerm(value: unknown): value is TeachingTerm {
  if (!isRecord(value) || !isSemester(value.code) || typeof value.start !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.start)) return false;
  const date = new Date(value.start);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.start;
}

function isTeachingCalendar(value: unknown): value is TeachingTerm[] {
  return Array.isArray(value) && value.length > 0 && value.every(isTeachingTerm);
}

export class SelectionTerm {
  private readonly remembered: LocalCache<string>;
  private readonly teachingCalendar: LocalCache<TeachingTerm[]>;

  constructor(
    cacheDirectory: string,
    private readonly query: CourseQuery,
    private readonly origin = backendOrigin,
  ) {
    this.remembered = new LocalCache(join(cacheDirectory, "semester", "open-selection.json"), isSemester);
    this.teachingCalendar = new LocalCache(join(cacheDirectory, "semester", "teaching-terms.json"), isTeachingCalendar);
  }

  async resolve() {
    const open = await this.query.openSemester().catch(() => undefined);
    if (open) {
      await this.remembered.update((old) => old === open ? undefined : open).catch(() => {});
      return open;
    }
    const previous = await this.remembered.read().catch(() => undefined);
    if (previous) return previous.data;

    const today = taipeiCalendar.format(new Date());
    const teachingTerms = await this.readTeachingTerms();
    if (teachingTerms) {
      const sorted = teachingTerms.toSorted((a, b) => a.start.localeCompare(b.start));
      return (sorted.findLast(({ start }) => start <= today) ?? sorted[0]).code;
    }

    const [year, month] = today.split("-").map(Number);
    return `${year - (month >= 8 ? 1911 : 1912)}${month >= 2 && month <= 7 ? 2 : 1}`;
  }

  private async readTeachingTerms() {
    const cached = await this.teachingCalendar.read().catch(() => undefined);
    if (cached && Date.now() - Date.parse(cached.lastUpdatedAt) < academicCalendarMaxAge) return cached.data;

    const response = await fetch(new URL("/v4/calendar/semesters", this.origin), {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
    if (!response?.ok) {
      await response?.body?.cancel().catch(() => {});
      return cached?.data;
    }
    const data: unknown = await response.json().catch(() => undefined);
    if (!isRecord(data) || !isTeachingCalendar(data.semesters)) return cached?.data;
    const terms = data.semesters.map(({ code, start }) => ({ code, start }));
    await this.teachingCalendar.write(terms).catch(() => {});
    return terms;
  }
}
