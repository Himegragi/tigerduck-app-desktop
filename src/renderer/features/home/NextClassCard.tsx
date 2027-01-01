import { ArrowLeftRight, CircleArrowRight, CircleCheck, MapPin } from "lucide-react";
import { useId, type CSSProperties } from "react";
import { taipeiTimeZone } from "../../../shared/calendar";
import { useLocalization, useMessages } from "../../localization";
import type { HomeClass } from "./use-home-courses";

const clockTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: taipeiTimeZone,
});

interface NextClassTarget {
  classes: HomeClass[];
  live: boolean;
}

/**
 * The Mac app's choice: the running classes with the latest start, else every class that starts
 * next. `classes` must be sorted by start.
 */
function nextOrCurrent(classes: HomeClass[], now: Date): NextClassTarget | undefined {
  const running = classes.filter((slot) => slot.start <= now && now < slot.end);
  if (running.length) {
    const latest = Math.max(...running.map((slot) => slot.start.getTime()));
    return { classes: running.filter((slot) => slot.start.getTime() === latest), live: true };
  }
  const next = classes.find((slot) => slot.start > now);
  if (!next) return undefined;
  return { classes: classes.filter((slot) => slot.start.getTime() === next.start.getTime()), live: false };
}

/** Whole hours and minutes, seconds dropped. The Mac app writes these units without localizing them. */
function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/** The running class or the next one within the classes given, as on the Mac home page. */
export function NextClassCard({ classes, known, now }: { classes: HomeClass[]; known: boolean; now: Date }) {
  const messages = useMessages();
  const titleId = useId();
  const target = nextOrCurrent(classes, now);
  return (
    <section className="home-card" aria-labelledby={titleId}>
      <h3 id={titleId} className="home-card-title">
        <CircleArrowRight aria-hidden="true" />{messages.widget_next_class}
      </h3>
      {known && !target && (
        <p className="home-card-empty"><CircleCheck aria-hidden="true" />{messages.widget_no_more_classes}</p>
      )}
      {target && <NextClass target={target} now={now} />}
    </section>
  );
}

function NextClass({ target, now }: { target: NextClassTarget; now: Date }) {
  const { locale, messages } = useLocalization();
  const [primary] = target.classes;
  const start = clockTime.format(primary.start);
  const end = clockTime.format(primary.end);
  const latestEnd = Math.max(...target.classes.map((slot) => slot.end.getTime()));
  const countdown = primary.start <= now && now.getTime() < latestEnd
    ? messages.desktop_widget_ends_in.replace("%@", () => duration(latestEnd - now.getTime()))
    : messages.desktop_widget_starts_in.replace("%@", () => duration(primary.start.getTime() - now.getTime()));
  return (
    <div className="next-class"
      style={primary.color ? { "--course-color": primary.color } as CSSProperties : undefined}>
      <div className="next-class-header">
        <p className="next-class-time">
          <span aria-hidden="true">{`${start}–${end}`}</span>
          <span className="next-class-spoken">
            {messages.a11y_time_range.replace("%1$s", () => start).replace("%2$s", () => end)}
          </span>
        </p>
        {target.live && (
          <span className="next-class-live">{messages.live_activity_status_in_class.toLocaleUpperCase(locale)}</span>
        )}
      </div>
      {target.classes.length >= 2 ? (
        <ul className="next-class-names">
          {target.classes.map((slot) => <li key={slot.id}>{slot.name}</li>)}
        </ul>
      ) : (
        <>
          <p className="next-class-name">{primary.name}</p>
          <NextClassRoom slot={primary} />
        </>
      )}
      <p className="next-class-countdown">{countdown}</p>
    </div>
  );
}

function NextClassRoom({ slot }: { slot: HomeClass }) {
  const messages = useMessages();
  const changed = slot.changedLocation;
  if (changed) {
    return (
      <p className="next-class-room next-class-room-changed">
        <ArrowLeftRight aria-hidden="true" />
        {changed.kind === "room" ? changed.room : messages.course_change_online}
      </p>
    );
  }
  if (!slot.room) return null;
  return <p className="next-class-room"><MapPin aria-hidden="true" />{slot.room}</p>;
}
