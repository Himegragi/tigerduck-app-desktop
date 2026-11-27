import { taipeiDate } from "../../../shared/calendar";
import { useMessages } from "../../localization";
import { NextClassCard } from "./NextClassCard";
import { TodayClassesCard } from "./TodayClassesCard";
import { useHomeCourses, useMinuteClock } from "./use-home-courses";
import "./home-course-cards.css";

const day = 24 * 60 * 60 * 1000;
/** The Mac app looks for the next class today and on the seven days after it. */
const nextClassDays = 7;

/** The "Today's courses" section of the home page. Time-dependent choices are made here, in the renderer. */
export function HomeCourseCards() {
  const messages = useMessages();
  const courses = useHomeCourses();
  const now = useMinuteClock();
  // Taipei keeps no daylight saving time, so whole days after now fall on the following Taipei dates.
  const upcoming = Array.from({ length: nextClassDays + 1 }, (_, offset) => taipeiDate(new Date(now.getTime() + offset * day)))
    .flatMap((date) => courses.classesOn(date));
  return (
    <div className="home-courses">
      <h2 className="home-section-title">{messages.home_section_today_courses}</h2>
      <div className="home-course-cards">
        <TodayClassesCard classes={courses.classesOn(taipeiDate(now))} known={courses.known} now={now} />
        <NextClassCard classes={upcoming} known={courses.known} now={now} />
      </div>
    </div>
  );
}
