import { useEffect, useState } from "react";
import { taipeiDate, taipeiTimeZone } from "../../../shared/calendar";
import { greetingHash, homeGreetingLifetime, type GreetingRule, type HomeGreetingCopy } from "../../../shared/home-greeting";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { useLocalization } from "../../localization";
import { useMinuteClock } from "./use-home-courses";

const taipeiTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: taipeiTimeZone,
});
const dayMs = 86_400_000;

function minuteOfDay(time: string): number | undefined {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function windowDay(rule: GreetingRule, today: string, minute: number): string | undefined {
  const start = minuteOfDay(rule.start);
  const end = minuteOfDay(rule.end);
  if (start === undefined || end === undefined) return;
  if (start === end) return today;
  if (start < end) return start <= minute && minute < end ? today : undefined;
  if (minute >= start) return today;
  if (minute < end) return new Date(Date.parse(today) - dayMs).toISOString().slice(0, 10);
}

function matchesDate(rule: GreetingRule, day: string): boolean {
  const weekday = new Date(day).getUTCDay() || 7;
  return (!rule.weekdays.length || rule.weekdays.includes(weekday)) &&
    (rule.date_from == null || day >= rule.date_from) && (rule.date_to == null || day <= rule.date_to);
}

function drawGreeting(copy: HomeGreetingCopy, now: Date, minute: number): GreetingRule | undefined {
  const today = taipeiDate(now);
  const matches = copy.rules.flatMap((rule) => {
    if (rule.weight < 1 || rule.weight > 100) return [];
    const day = windowDay(rule, today, minute);
    return day && matchesDate(rule, day) ? [{ rule, day }] : [];
  });
  if (!matches.length) return;

  // Mac uses the earliest matching window's start day and numerically sorted IDs for the seed.
  // The weighted ranges themselves follow the backend's original order.
  const day = matches.map((match) => match.day).sort()[0];
  const ids = matches.map(({ rule }) => rule.id).sort((a, b) => a - b).join(",");
  const total = matches.reduce((sum, { rule }) => sum + rule.weight, 0);
  let roll = greetingHash(`${day}|${ids}`, copy.deviceSeed) % total;
  for (const { rule } of matches) {
    roll -= rule.weight;
    if (roll < 0) return rule;
  }
}

function builtInGreeting(minute: number): TranslationKey {
  if (minute >= 5 * 60 && minute < 12 * 60) return "greeting_morning";
  if (minute >= 12 * 60 && minute < 18 * 60) return "greeting_afternoon";
  return "greeting_evening";
}

export function HomeGreeting() {
  const { locale, messages } = useLocalization();
  const [copy, setCopy] = useState<HomeGreetingCopy>();
  useEffect(() => {
    let awaitingInitial = true;
    const unsubscribe = window.tigerDuck.onHomeGreetingChanged((value) => {
      awaitingInitial = false;
      setCopy(value);
    });
    void window.tigerDuck.getHomeGreeting().then((value) => {
      if (awaitingInitial) setCopy(value);
    }, () => {});
    return () => {
      awaitingInitial = false;
      unsubscribe();
    };
  }, []);
  const now = useMinuteClock();
  const minute = minuteOfDay(taipeiTime.format(now)) ?? 0;
  const rule = copy && now.getTime() - copy.fetchedAt < homeGreetingLifetime ? drawGreeting(copy, now, minute) : undefined;
  const language = new Intl.Locale(locale).language;
  const text = language === "zh" || language === "yue" ? rule?.text_zh
    : language === "en" ? rule?.text_en : undefined;
  return <h2 className="home-greeting">{text || messages[builtInGreeting(minute)]}</h2>;
}
