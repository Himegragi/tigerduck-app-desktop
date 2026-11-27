import { taipeiDate } from "../../../shared/calendar";
import { useMessages } from "../../localization";
import { TodayClassesCard } from "./TodayClassesCard";
import { useHomeCourses, useMinuteClock } from "./use-home-courses";
import "./home-course-cards.css";

/** The "Today's courses" section of the home page. Time-dependent choices are made here, in the renderer. */
export function HomeCourseCards() {
  const messages = useMessages();
  const courses = useHomeCourses();
  const now = useMinuteClock();
  return (
    <div className="home-courses">
      <h2 className="home-section-title">{messages.home_section_today_courses}</h2>
      <div className="home-course-cards">
        <TodayClassesCard classes={courses.classesOn(taipeiDate(now))} known={courses.known} now={now} />
      </div>
    </div>
  );
}
