import { taipeiDate, taipeiTimeZone, type CalendarEvent } from "../../shared/calendar";

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseDate(value: string, parameters: string) {
  const parts = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
  if (!parts) return;
  const [, year, month, day, hours, minutes, seconds, utc] = parts;
  const date = `${year}-${month}-${day}`;
  if (!isCalendarDate(date)) return;
  if (hours === undefined) return { day: date, time: Date.parse(date), allDay: true };
  if (Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return;

  const wallTime = Date.parse(`${date}T${hours}:${minutes}:${seconds}Z`);
  const time = utc ? wallTime : zonedTime(wallTime, /(?:^|;)TZID="?([^";]+)"?/i.exec(parameters)?.[1]);
  return { day: taipeiDate(new Date(time)), time, allDay: false };
}

function zonedTime(wallTime: number, zone = taipeiTimeZone): number {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" });
  } catch {
    return zonedTime(wallTime, taipeiTimeZone);
  }
  function offset(time: number) {
    const name = formatter.formatToParts(time).find((part) => part.type === "timeZoneName")?.value;
    const parts = /^GMT([+-])(\d{2}):(\d{2})/.exec(name ?? "");
    if (!parts) return 0;
    const [, sign, hours, minutes] = parts;
    return (Number(hours) * 60 + Number(minutes)) * 60_000 * (sign === "-" ? -1 : 1);
  }
  // The zone's offset can differ between the wall-clock approximation and the actual instant.
  return wallTime - offset(wallTime - offset(wallTime));
}

function unescapeText(value: string) {
  return value.replace(/\\([nN,;\\])/g, (_, character: string) =>
    character.toLowerCase() === "n" ? "\n" : character);
}

function parseEvent(lines: string): CalendarEvent | undefined {
  const properties = new Map<string, { parameters: string; value: string }>();
  let depth = 0;
  for (const line of lines.split(/\r?\n/)) {
    if (line.startsWith("BEGIN:")) depth += 1;
    else if (line.startsWith("END:")) depth -= 1;
    else if (depth === 0) {
      const content = /^([A-Z]+)([^:]*):(.*)$/i.exec(line);
      if (!content) continue;
      const [, name, parameters, value] = content;
      if (!properties.has(name.toUpperCase())) properties.set(name.toUpperCase(), { parameters, value });
    }
  }

  const summary = properties.get("SUMMARY")?.value;
  const dtStart = properties.get("DTSTART");
  const dtEnd = properties.get("DTEND");
  if (!summary || !dtStart) return;
  const first = parseDate(dtStart.value, dtStart.parameters);
  const last = dtEnd && parseDate(dtEnd.value, dtEnd.parameters);
  if (!first || (dtEnd && (!last || last.allDay !== first.allDay || last.time <= first.time))) return;

  // As on Apple, multi-day rows repeat at the starting Taipei time up to exclusive DTEND.
  const days = last ? Math.floor((last.time - first.time - 1) / 86_400_000) : 0;
  const end = new Date(Date.parse(first.day) + days * 86_400_000).toISOString().slice(0, 10);
  const title = unescapeText(summary);
  const uid = properties.get("UID")?.value;
  return {
    source: "school", id: `school:${uid ? unescapeText(uid) : title}:${first.time}`, title,
    start: first.day, end, startsAt: first.allDay ? null : new Date(first.time).toISOString(),
  };
}

export function parseSchoolEvents(text: string): CalendarEvent[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "").trim();
  if (!/^BEGIN:VCALENDAR\r?\n/i.test(unfolded) || !/\r?\nEND:VCALENDAR$/i.test(unfolded)) {
    throw new Error("Invalid school calendar");
  }
  const events = new Map<string, CalendarEvent>();
  for (const match of unfolded.matchAll(/^BEGIN:VEVENT\r?\n([\s\S]*?)^END:VEVENT\r?$/gmi)) {
    const event = parseEvent(match[1]);
    if (event) events.set(event.id, event);
  }
  if (!events.size) throw new Error("School calendar has no usable events");
  return [...events.values()];
}
