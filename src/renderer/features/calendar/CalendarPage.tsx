import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AssignmentError, AssignmentSnapshot } from "../../../shared/assignments";
import {
  taipeiDate, taipeiTimeZone, type CalendarEvent, type CalendarRefreshError, type CalendarSnapshot,
} from "../../../shared/calendar";
import type { Messages } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { NoNetworkNotice, SyncControls } from "../../components/SyncControls";
import { useLocalization } from "../../localization";
import { assignmentsDueOnReturn, refreshAssignments, useWindowReturn } from "../../window-return";
import "./calendar.css";

const weekdays = [
  "weekday_sun_short", "weekday_mon_short", "weekday_tue_short", "weekday_wed_short",
  "weekday_thu_short", "weekday_fri_short", "weekday_sat_short",
] as const;

const sourceNames = {
  school: "calendar_source_school",
  holiday: "calendar_source_holiday",
  semester: "calendar_source_semester",
  moodle: "calendar_source_moodle",
} as const;

// Mac's day-cell order (MacCalendarDayCell); desktop has no exam events.
const markerOrder =["moodle", "school", "holiday", "semester"] as const;

type DayEvent = CalendarEvent | {
  id: string;
  source: "moodle";
  start: string;
  end: string;
  startsAt: string;
  title: string;
  assignmentId: number;
};

function assignmentDeadlines(snapshot: AssignmentSnapshot | undefined): DayEvent[] {
  return (snapshot?.items ?? []).flatMap(({ id, dueAt, title }) => {
    if (dueAt === null) return [];
    const instant = new Date(dueAt);
    const date = taipeiDate(instant);
    return [{
      id: `moodle:${id}`, source: "moodle", assignmentId: id, title,
      start: date, end: date, startsAt: instant.toISOString(),
    }];
  });
}

function eventTitle(event: DayEvent, locale: string, messages: Messages) {
  switch (event.source) {
    case "school":
    case "moodle": return event.title;
    case "holiday":
      return ["zh", "yue"].includes(new Intl.Locale(locale).language)
        ? event.nameZh || event.nameEn : event.nameEn || event.nameZh;
    case "semester":
      return messages[event.boundary === "start" ? "calendar_semester_start" : "calendar_semester_end"]
        .replace("%1$@", () => event.term);
  }
}

function monthDate(date: Date, offset = 0, day = 1) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, day));
}

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

interface CalendarPageProps extends SchoolPageProps {
  onOpenAssignment: (id: number) => void;
}

function Calendar({ onLogin, onOpenAssignment }: Omit<CalendarPageProps, "studentId">) {
  const { locale, messages } = useLocalization();
  const today = taipeiDate(new Date());
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(() => monthDate(new Date(today)));
  const [snapshot, setSnapshot] = useState<CalendarSnapshot>();
  const [assignments, setAssignments] = useState<AssignmentSnapshot>();
  const [error, setError] = useState<CalendarRefreshError>();
  const [assignmentError, setAssignmentError] = useState<AssignmentError>();
  const [loading, setLoading] = useState(true);

  const refreshMoodle = useCallback(() => {
    setAssignmentError(undefined);
    return refreshAssignments().then((result) => {
      const next = result.snapshot;
      if (next) {
        setAssignments((previous) => "error" in result && result.error === "unreachable"
          ? previous ?? next : next);
      }
      if ("error" in result) setAssignmentError(result.error);
    }, () => setAssignmentError("unavailable"));
  }, []);
  const refresh = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    await Promise.all([
      window.tigerDuck.refreshCalendar().then((result) => {
        if (result.ok) setSnapshot(result.snapshot);
        else setError(result.error);
      }, () => setError("unavailable")),
      refreshMoodle(),
    ]);
    setLoading(false);
  }, [refreshMoodle]);
  useWindowReturn(useCallback(() => {
    if (assignmentsDueOnReturn()) void refreshMoodle();
  }, [refreshMoodle]));
  useEffect(() => {
    let mounted = true;
    void Promise.all([
      window.tigerDuck.getCachedCalendar().catch(() => undefined),
      window.tigerDuck.getCachedAssignments().catch(() => undefined),
    ]).then(([cached, cachedAssignments]) => {
      if (!mounted) return;
      setSnapshot(cached);
      setAssignments(cachedAssignments);
      return refresh();
    });
    return () => { mounted = false; };
  }, [refresh]);
  useEffect(() => {
    const changeMonth = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.defaultPrevented) return;
      const offset = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      const target = event.target;
      if (offset === undefined || (target instanceof HTMLElement
        && (target.isContentEditable || target.matches("input, textarea, select")))) return;
      event.preventDefault();
      setMonth((current) => monthDate(current, offset));
    };
    window.addEventListener("keydown", changeMonth);
    return () => window.removeEventListener("keydown", changeMonth);
  }, []);

  const monthFormat = new Intl.DateTimeFormat(locale, {
    year: "numeric", month: "long", calendar: "gregory", timeZone: "UTC",
  });
  const dayFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "full", calendar: "gregory", timeZone: "UTC",
  });
  const timeFormat = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: taipeiTimeZone });
  const numbers = new Intl.NumberFormat(locale);
  const daysInMonth = monthDate(month, 1, 0).getUTCDate();
  const events = [...(snapshot?.data ?? []), ...assignmentDeadlines(assignments)];
  const eventsOn = (date: string) => events.filter(({ start, end }) => start <= date && date <= end);
  const dayEvents = eventsOn(selected);
  const monthTitle = monthFormat.format(month);
  const offline = error === "offline" || assignmentError === "unreachable";
  const failed = error !== undefined || assignmentError !== undefined;
  const lastUpdatedAt = [snapshot?.lastUpdatedAt, assignments?.lastUpdatedAt].filter(Boolean).sort()[0] ?? undefined;

  return (
    <div className="calendar-page">
      <div className="calendar-toolbar">
        {offline && <NoNetworkNotice />}
        <button type="button" title={messages.desktop_action_jump_to_today} onClick={() => {
          setSelected(today);
          setMonth(monthDate(new Date(today)));
        }}>{messages.calendar_today}</button>
        <SyncControls
          lastUpdatedAt={lastUpdatedAt}
          isRefreshing={loading}
          failed={failed}
          onRefresh={() => void refresh()}
        />
      </div>
      {error === "unavailable" && (
        <p className="calendar-error" role="alert">
          {messages.error_invalid_server_response}
        </p>
      )}
      {assignmentError === "unavailable" && (
        <p className="calendar-error" role="alert">
          {messages.calendar_source_moodle}{" · "}{messages.course_moodle_refresh_failed}
        </p>
      )}
      {assignmentError === "session-expired" && (
        <p className="calendar-error" role="alert">
          {messages.error_session_expired}{" "}
          <button type="button" onClick={onLogin}>{messages.action_sign_in_again}</button>
        </p>
      )}
      <section className="calendar-card" aria-labelledby="calendar-month-title">
        <div className="calendar-month-nav">
          <button type="button" aria-label={messages.calendar_previous_month}
            onClick={() => setMonth((current) => monthDate(current, -1))}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <h2 id="calendar-month-title" aria-live="polite">{monthTitle}</h2>
          <button type="button" aria-label={messages.calendar_next_month}
            onClick={() => setMonth((current) => monthDate(current, 1))}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="calendar-grid">
          {weekdays.map((weekday) => <div className="calendar-weekday" key={weekday}>{messages[weekday]}</div>)}
          {Array.from({ length: month.getUTCDay() }, (_, index) => <div key={index} aria-hidden="true" />)}
          {Array.from({ length: daysInMonth }, (_, index) => {
            const date = monthDate(month, 0, index + 1);
            const key = dayKey(date);
            const dayItems = eventsOn(key);
            const sourceMarkers = markerOrder
              .filter((source) => dayItems.some((event) => event.source === source)).slice(0, 3);
            const label = messages.a11y_calendar_day.replace(/%1\$[@s]|%2\$(?:ll)?d/g, (placeholder) =>
              placeholder.startsWith("%1") ? dayFormat.format(date) : numbers.format(dayItems.length));
            return (
              <button type="button" key={key} className="calendar-day" aria-label={label}
                aria-pressed={key === selected} aria-current={key === today ? "date" : undefined}
                onClick={() => setSelected(key)}>
                {numbers.format(index + 1)}
                <span className="calendar-day-markers" aria-hidden="true">
                  {sourceMarkers.map((source) => <span className="calendar-marker" key={source} data-source={source} />)}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <section className="calendar-card" aria-labelledby="calendar-date-title">
        <h2 id="calendar-date-title">{dayFormat.format(new Date(selected))}</h2>
        {dayEvents.length > 0 ? (
          <ul className="calendar-events">
            {dayEvents.map((event) => {
              const content = (
                <>
                  <span className="calendar-marker" data-source={event.source} aria-hidden="true" />
                  <span className="calendar-event-label">
                    <span>{eventTitle(event, locale, messages)}</span>
                    <small>{messages[sourceNames[event.source]]}</small>
                  </span>
                  {"startsAt" in event && event.startsAt && <time dateTime={event.startsAt}>
                    {timeFormat.format(new Date(event.startsAt))}
                  </time>}
                </>
              );
              return (
                <li key={event.id}>
                  {event.source === "moodle" ? (
                    <button type="button" className="calendar-event" onClick={() => onOpenAssignment(event.assignmentId)}>
                      {content}
                    </button>
                  ) : <div className="calendar-event">{content}</div>}
                </li>
              );
            })}
          </ul>
        ) : !loading && !failed && <p className="calendar-empty">{messages.calendar_no_events_on_day}</p>}
      </section>
    </div>
  );
}

export function CalendarPage({ studentId, onLogin, onOpenAssignment }: CalendarPageProps) {
  if (studentId) return <Calendar key={studentId} onLogin={onLogin} onOpenAssignment={onOpenAssignment} />;
  return <LoginRequired messageKey="common_sign_in_required_feature" onLogin={onLogin} />;
}
