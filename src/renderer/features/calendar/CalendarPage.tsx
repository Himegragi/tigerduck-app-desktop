import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  taipeiDate, taipeiTimeZone, type CalendarEvent, type CalendarRefreshError, type CalendarSnapshot,
} from "../../../shared/calendar";
import type { Messages } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
import "./calendar.css";

const weekdays = [
  "weekday_sun_short", "weekday_mon_short", "weekday_tue_short", "weekday_wed_short",
  "weekday_thu_short", "weekday_fri_short", "weekday_sat_short",
] as const;

const sourceNames = {
  school: "calendar_source_school",
  holiday: "calendar_source_holiday",
  semester: "calendar_source_semester",
} as const;

function eventTitle(event: CalendarEvent, locale: string, messages: Messages) {
  switch (event.source) {
    case "school": return event.title;
    case "holiday":
      return ["zh", "yue"].includes(new Intl.Locale(locale).language)
        ? event.nameZh || event.nameEn : event.nameEn || event.nameZh;
    case "semester":
      return messages[event.boundary === "start" ? "calendar_semester_start" : "calendar_semester_end"]
        .replace(/%(?:1\$)?[@s]/, () => event.term);
  }
}

function monthDate(date: Date, offset = 0, day = 1) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, day));
}

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function Calendar() {
  const { locale, messages } = useLocalization();
  const today = taipeiDate(new Date());
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(() => monthDate(new Date(today)));
  const [snapshot, setSnapshot] = useState<CalendarSnapshot>();
  const [error, setError] = useState<CalendarRefreshError>();
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const result = await window.tigerDuck.refreshCalendar();
      if (result.ok) setSnapshot(result.snapshot);
      else setError(result.error);
    } catch {
      setError("unavailable");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    let mounted = true;
    void window.tigerDuck.getCachedCalendar().catch(() => undefined).then((cached) => {
      if (!mounted) return;
      setSnapshot(cached);
      return refresh();
    });
    return () => { mounted = false; };
  }, [refresh]);

  const monthFormat = new Intl.DateTimeFormat(locale, {
    year: "numeric", month: "long", calendar: "gregory", timeZone: "UTC",
  });
  const dayFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "full", calendar: "gregory", timeZone: "UTC",
  });
  const timeFormat = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: taipeiTimeZone });
  const updateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const numbers = new Intl.NumberFormat(locale);
  const daysInMonth = monthDate(month, 1, 0).getUTCDate();
  const eventsOn = (date: string) => (snapshot?.data ?? []).filter(({ start, end }) => start <= date && date <= end);
  const dayEvents = eventsOn(selected);
  const monthTitle = monthFormat.format(month);

  return (
    <div className="calendar-page">
      <div className="calendar-toolbar">
        <div className="calendar-update">
          {snapshot ? (
            <>
              <span>{messages.sync_status_last_updated}</span>{" "}
              <time dateTime={snapshot.lastUpdatedAt}>{updateFormat.format(new Date(snapshot.lastUpdatedAt))}</time>
            </>
          ) : messages.sync_status_never_updated}
        </div>
        <button type="button" onClick={() => {
          setSelected(today);
          setMonth(monthDate(new Date(today)));
        }}>{messages.calendar_today}</button>
        <button type="button" disabled={loading} onClick={() => void refresh()}>
          {loading ? messages.desktop_action_refreshing : messages.desktop_action_refresh}
        </button>
      </div>
      {error && (
        <p className="calendar-error" role="alert">
          {messages[error === "offline" ? "error_network_unavailable" : "error_invalid_server_response"]}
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
            const sourceMarkers = new Set(dayItems.map((event) => event.source));
            const label = messages.a11y_calendar_day.replace(/%1\$[@s]|%2\$(?:ll)?d/g, (placeholder) =>
              placeholder.startsWith("%1") ? dayFormat.format(date) : numbers.format(dayItems.length));
            return (
              <button type="button" key={key} className="calendar-day" aria-label={label}
                aria-pressed={key === selected} aria-current={key === today ? "date" : undefined}
                onClick={() => setSelected(key)}>
                {numbers.format(index + 1)}
                <span className="calendar-day-markers" aria-hidden="true">
                  {[...sourceMarkers].map((source) => <span className="calendar-marker" key={source} data-source={source} />)}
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
            {dayEvents.map((event) => (
              <li key={event.id}>
                <span className="calendar-marker" data-source={event.source} aria-hidden="true" />
                <div>
                  <div>{eventTitle(event, locale, messages)}</div>
                  <small>{messages[sourceNames[event.source]]}</small>
                </div>
                {event.source === "school" && event.startsAt && <time dateTime={event.startsAt}>
                  {timeFormat.format(new Date(event.startsAt))}
                </time>}
              </li>
            ))}
          </ul>
        ) : !loading && !error && <p className="calendar-empty">{messages.calendar_no_events_on_day}</p>}
      </section>
    </div>
  );
}

export function CalendarPage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return <Calendar key={studentId} />;
  return <LoginRequired messageKey="desktop_calendar_sign_in_required_message" onLogin={onLogin} />;
}
