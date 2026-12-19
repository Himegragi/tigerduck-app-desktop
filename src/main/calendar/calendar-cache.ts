import type { CalendarEvent, CalendarRefreshResult } from "../../shared/calendar";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin } from "../school/school-login";
import type { CalendarClient } from "./calendar-client";
import { isCalendarDate } from "./school-events";

type SchoolSession = NonNullable<ReturnType<SchoolLogin["getSession"]>>;

function isEvent(value: unknown): value is CalendarEvent {
  if (typeof value !== "object" || value === null) return false;
  const { id, source, start, end, title, startsAt, nameZh, nameEn, term, boundary } =
    value as Record<string, unknown>;
  if (typeof id !== "string" || !isCalendarDate(start) || !isCalendarDate(end) || end < start) return false;
  switch (source) {
    case "school":
      return typeof title === "string" &&
        (startsAt === null || (typeof startsAt === "string" && Number.isFinite(Date.parse(startsAt))));
    case "holiday":
      return typeof nameZh === "string" && typeof nameEn === "string";
    case "semester":
      return typeof term === "string" && (boundary === "start" || boundary === "end");
    default:
      return false;
  }
}

export function isCalendarEvents(data: unknown): data is CalendarEvent[] {
  return Array.isArray(data) && data.every(isEvent);
}

export class CalendarCache {
  private pending?: { session: SchoolSession; controller: AbortController; result: Promise<CalendarRefreshResult> };
  /** Bumped when the backend changes, so events from the old backend are not kept. */
  private generation = 0;

  constructor(
    private readonly cache: LocalCache<CalendarEvent[]>,
    private readonly client: CalendarClient,
    private readonly school: SchoolLogin,
  ) {}

  async read() {
    const session = this.school.getSession();
    if (!session) return undefined;
    const generation = this.generation;
    const snapshot = await this.cache.read().catch(() => undefined);
    return session === this.school.getSession() && generation === this.generation ? snapshot : undefined;
  }

  async refresh(): Promise<CalendarRefreshResult> {
    const session = this.school.getSession();
    if (!session) return { ok: false, error: "unavailable" };
    if (this.pending?.session === session) return this.pending.result;
    this.cancel();
    const controller = new AbortController();
    const result = this.fetchAndSave(session, controller.signal);
    this.pending = { session, controller, result };
    try {
      return await result;
    } finally {
      if (this.pending?.result === result) this.pending = undefined;
    }
  }

  cancel() {
    this.pending?.controller.abort();
    this.pending = undefined;
  }

  /** Mac's AcademicCalendarStore.endpointDidChange: the calendar is fetched again from the new backend. */
  async forget() {
    this.generation += 1;
    this.cancel();
    await this.cache.clear().catch(() => {});
  }

  private async fetchAndSave(session: SchoolSession, signal: AbortSignal): Promise<CalendarRefreshResult> {
    const isCurrent = () => !signal.aborted && session === this.school.getSession();
    const result = await this.client.fetchEvents(signal);
    if (!isCurrent()) return { ok: false, error: "cancelled" };
    if (!result.ok) return result;
    const data = result.events;
    let snapshot;
    try {
      await this.cache.write(data, isCurrent);
      if (isCurrent()) snapshot = await this.cache.read();
    } catch {
      console.warn("Unable to save the calendar cache");
    }
    if (!isCurrent()) return { ok: false, error: "cancelled" };
    return { ok: true, snapshot: snapshot ?? { data, lastUpdatedAt: new Date().toISOString() } };
  }
}
