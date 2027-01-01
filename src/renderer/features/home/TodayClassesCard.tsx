import { ArrowLeftRight, CalendarClock, CircleCheck } from "lucide-react";
import { useId, type CSSProperties } from "react";
import { taipeiTimeZone } from "../../../shared/calendar";
import { useLocalization, useMessages } from "../../localization";
import type { HomeClass } from "./use-home-courses";

const visibleClasses = 6;

const startTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: taipeiTimeZone,
});

/** Today's classes in start order, as on the Mac home page. */
export function TodayClassesCard({ classes, known, now }: { classes: HomeClass[]; known: boolean; now: Date }) {
  const { locale, messages } = useLocalization();
  const hidden = classes.length - visibleClasses;
  const titleId = useId();
  return (
    <section className="home-card" aria-labelledby={titleId}>
      <h3 id={titleId} className="home-card-title">
        <CalendarClock aria-hidden="true" />{messages.calendar_today}
      </h3>
      {known && classes.length === 0 && (
        <p className="home-card-empty"><CircleCheck aria-hidden="true" />{messages.widget_no_classes_today}</p>
      )}
      {classes.length > 0 && (
        <ul className="today-classes">
          {classes.slice(0, visibleClasses).map((slot) => <TodayClassRow key={slot.id} slot={slot} now={now} />)}
        </ul>
      )}
      {hidden > 0 && (
        <p className="home-card-more">
          {messages.desktop_widget_more_count.replace("%1$d", () => new Intl.NumberFormat(locale).format(hidden))}
        </p>
      )}
    </section>
  );
}

function TodayClassRow({ slot, now }: { slot: HomeClass; now: Date }) {
  const messages = useMessages();
  const live = slot.start <= now && now < slot.end;
  const past = !live && slot.end <= now;
  const className = ["today-class", live && "today-class-live", past && "today-class-past"].filter(Boolean).join(" ");
  return (
    <li className={className} style={slot.color ? { "--course-color": slot.color } as CSSProperties : undefined}>
      <span className="today-class-bar" aria-hidden="true" />
      <time dateTime={slot.start.toISOString()}>{startTime.format(slot.start)}</time>
      <span className="today-class-name">{slot.name}</span>
      {slot.changedLocation && (
        <span className="today-class-room">
          <ArrowLeftRight aria-hidden="true" />
          {slot.changedLocation.kind === "room" ? slot.changedLocation.room : messages.course_change_online}
        </span>
      )}
      {live && <span className="today-class-now">{messages.desktop_widget_now}</span>}
    </li>
  );
}
