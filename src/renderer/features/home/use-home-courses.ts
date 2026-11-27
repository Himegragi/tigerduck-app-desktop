import { useEffect, useState } from "react";
import type { CalendarEvent } from "../../../shared/calendar";
import { courseLanguage, courseOverrideKey, type CourseOverrides } from "../../../shared/course-overrides";
import type { Timetable, TimetableRefresh } from "../../../shared/timetable";
import { useLocalization } from "../../localization";
import { useCourseChanges } from "../timetable/useCourseChanges";
import { classSlotsOn, isClassDay, type ClassSlot } from "./class-slots";

export interface HomeClass extends ClassSlot {
  name: string;
  color?: string;
}

export interface HomeCourses {
  /** False until a saved or fresh timetable is known, so an empty card is never shown for missing data. */
  known: boolean;
  /** The classes held on a Taipei `YYYY-MM-DD` day, with the student's display names and colours. */
  classesOn(day: string): HomeClass[];
}

/** The signed-in student's timetable for the home cards: the saved copy first, then a refreshed one. */
export function useHomeCourses(): HomeCourses {
  const { locale } = useLocalization();
  const language = courseLanguage(locale);
  const [timetable, setTimetable] = useState<Timetable>();
  const [overrides, setOverrides] = useState<CourseOverrides>();
  const changes = useCourseChanges(0);
  const [calendar, setCalendar] = useState<CalendarEvent[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      const cached = await window.tigerDuck.getCachedTimetable().catch(() => undefined);
      if (!active) return;
      if (cached) setTimetable(cached.data);
      const result = await window.tigerDuck.refreshTimetable()
        .catch((): TimetableRefresh => ({ status: "unavailable" }));
      if (active && result.status === "updated") setTimetable(result.snapshot.data);
    }
    void load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getCourseOverrides().then((result) => { if (active) setOverrides(result); }, () => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      const cached = await window.tigerDuck.getCachedCalendar().catch(() => undefined);
      if (!active) return;
      if (cached) setCalendar(cached.data);
      const result = await window.tigerDuck.refreshCalendar().catch(() => undefined);
      if (active && result?.ok) setCalendar(result.snapshot.data);
    }
    void load();
    return () => { active = false; };
  }, []);

  return {
    known: Boolean(timetable),
    classesOn(day) {
      if (!timetable || !isClassDay(day, calendar)) return [];
      const dayChanges = changes?.term === timetable.semester ? changes.changes : [];
      return classSlotsOn(day, timetable, dayChanges).map((slot) => {
        const override = overrides?.[courseOverrideKey(timetable.semester, slot.courseNo)];
        const course = timetable.courses.find((candidate) => candidate.courseNo === slot.courseNo);
        return {
          ...slot,
          name: override?.names[language]?.value ?? course?.schoolName ?? slot.courseNo,
          color: override?.color?.value ?? undefined,
        };
      });
    },
  };
}

/** The current time, updated at every wall-clock minute. */
export function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    function schedule() {
      timer = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, 60_000 - (Date.now() % 60_000));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}
