import { taipeiDate } from "../../../shared/calendar";
import type { CourseMaterialSection } from "../../../shared/course-materials";

const day = 86_400_000;

function nearestDate(month: number, date: number, today: number) {
  const year = new Date(today).getUTCFullYear();
  return [year - 1, year, year + 1].map(y => Date.UTC(y, month - 1, date))
    .filter(time => new Date(time).getUTCMonth() === month - 1 && new Date(time).getUTCDate() === date)
    .sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0];
}

export function currentMaterialSection(sections: CourseMaterialSection[], weeklyStart?: number) {
  const today = Date.parse(taipeiDate(new Date()));
  if (weeklyStart !== undefined) {
    const start = Date.parse(taipeiDate(new Date(weeklyStart * 1000)));
    const week = 1 + Math.floor((today - start) / (7 * day));
    return week > 0 ? sections.find(section => section.number === week)?.id : undefined;
  }
  let previousStart = -Infinity;
  let current: number | undefined;
  for (const section of sections) {
    const dates = Array.from(section.name.matchAll(/(?<!\d)(\d{1,2})(?:[/／]|\s*月\s*)(\d{1,2})(?!\d)/g),
      match => nearestDate(Number(match[1]), Number(match[2]), today)).filter(date => date !== undefined);
    const start = dates[0];
    if (start === undefined) continue;
    if (start < previousStart) return undefined;
    previousStart = start;
    if (start <= today) {
      const end = Math.max(start + 7 * day, dates[dates.length - 1] + day);
      current = today < end ? section.id : undefined;
    }
  }
  return current;
}
