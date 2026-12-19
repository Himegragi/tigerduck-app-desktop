export const taipeiTimeZone = "Asia/Taipei";

const taipeiDay = new Intl.DateTimeFormat("en-CA", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: taipeiTimeZone,
});

export function taipeiDate(date: Date) {
  return taipeiDay.format(date);
}

interface DateRange {
  id: string;
  start: string;
  end: string;
}

export type CalendarEvent = DateRange & (
  | { source: "school"; title: string; startsAt: string | null }
  | { source: "holiday"; nameZh: string; nameEn: string }
  | { source: "semester"; term: string; boundary: "start" | "end" }
);

export interface CalendarSnapshot {
  data: CalendarEvent[];
  lastUpdatedAt: string;
}

export type CalendarRefreshError = "offline" | "unavailable";

export type CalendarRefreshResult =
  | { ok: true; snapshot: CalendarSnapshot }
  | { ok: false; error: CalendarRefreshError | "cancelled" };
