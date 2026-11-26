import type { CalendarEvent, CalendarRefreshResult } from "../../shared/calendar";
import { LocalCache } from "../local-cache";
import type { CalendarClient } from "./calendar-client";
import { isCalendarDate } from "./school-events";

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

export class CalendarCache {
  private readonly cache: LocalCache<CalendarEvent[]>;
  private pending?: Promise<CalendarRefreshResult>;

  constructor(path: string, private readonly client: CalendarClient) {
    this.cache = new LocalCache(path, (data): data is CalendarEvent[] => Array.isArray(data) && data.every(isEvent));
  }

  read() {
    return this.cache.read().catch(() => undefined);
  }

  refresh() {
    this.pending ??= this.fetchAndSave().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async fetchAndSave(): Promise<CalendarRefreshResult> {
    const result = await this.client.fetchEvents();
    if (!result.ok) return result;
    const data = result.events;
    let snapshot;
    try {
      await this.cache.write(data);
      snapshot = await this.cache.read();
    } catch {
      console.warn("Unable to save the calendar cache");
    }
    return { ok: true, snapshot: snapshot ?? { data, lastUpdatedAt: new Date().toISOString() } };
  }
}
