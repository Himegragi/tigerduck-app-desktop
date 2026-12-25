import { join } from "node:path";
import { taipeiDate } from "../../shared/calendar";
import type { BackendHttp } from "../backend-http";
import { LocalCache } from "../local-cache";
import { isRecord, isSemester } from "../timetable/course-selection";
import { isCalendarDate } from "./school-events";

export const academicCalendarPath = "/v4/calendar/semesters";

const academicCalendarMaxAge = 24 * 60 * 60 * 1_000;

interface TeachingTerm {
  code: string;
  start: string;
}

export function isTeachingTerm(value: unknown): value is TeachingTerm {
  return isRecord(value) && typeof value.code === "string" && isCalendarDate(value.start);
}

function isTeachingCalendar(value: unknown): value is TeachingTerm[] {
  return Array.isArray(value) && value.length > 0 && value.every((term) => isTeachingTerm(term) && isSemester(term.code));
}

export function semesterCode(value: string) {
  return value.replaceAll(" ", "").toUpperCase();
}

export class TeachingTerms {
  private readonly teachingCalendar: LocalCache<TeachingTerm[]>;
  private loading?: Promise<string>;
  /** Bumped when the backend changes, so an answer from the old backend is not kept. */
  private generation = 0;

  constructor(cacheDirectory: string, private readonly backend: BackendHttp) {
    this.teachingCalendar = new LocalCache(join(cacheDirectory, "semester", "teaching-terms.json"), isTeachingCalendar);
  }

  current() {
    return this.loading ??= this.resolveCurrent().finally(() => { this.loading = undefined; });
  }

  private async resolveCurrent() {
    const today = taipeiDate(new Date());
    const teachingTerms = await this.readTeachingTerms();
    if (teachingTerms) {
      const sorted = teachingTerms.toSorted((a, b) => a.start.localeCompare(b.start));
      return semesterCode((sorted.findLast(({ start }) => start <= today) ?? sorted[0]).code);
    }

    const [year, month] = today.split("-").map(Number);
    return `${year - (month >= 8 ? 1911 : 1912)}${month >= 2 && month <= 7 ? 2 : 1}`;
  }

  /** Mac's AcademicCalendarStore.endpointDidChange: the next read asks the new backend. */
  async forget() {
    this.generation += 1;
    this.loading = undefined;
    await this.teachingCalendar.clear().catch(() => {});
  }

  private async readTeachingTerms() {
    const generation = this.generation;
    const cached = await this.teachingCalendar.read().catch(() => undefined);
    if (cached && Date.now() - Date.parse(cached.lastUpdatedAt) < academicCalendarMaxAge) return cached.data;

    const response = await this.backend.fetch(academicCalendarPath, {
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
    if (generation === this.generation) await this.teachingCalendar.write(terms).catch(() => {});
    return terms;
  }
}
