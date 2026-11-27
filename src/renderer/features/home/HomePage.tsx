import { Fragment } from "react";
import { taipeiTimeZone } from "../../../shared/calendar";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useMessages } from "../../localization";
import { AssignmentMarkConflictAlert } from "./AssignmentMarkConflictAlert";
import { HomeAssignments } from "./HomeAssignments";
import { HomeCourseCards } from "./HomeCourseCards";
import "./home.css";

const taipeiHour = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: taipeiTimeZone });

function greetingKey(now: Date): TranslationKey {
  const hour = Number(taipeiHour.format(now));
  if (hour >= 5 && hour < 12) return "greeting_morning";
  if (hour >= 12 && hour < 18) return "greeting_afternoon";
  return "greeting_evening";
}

export function HomePage({ studentId, onLogin }: SchoolPageProps) {
  const messages = useMessages();
  return (
    <div className="home-page">
      <h2 className="home-greeting">{messages[greetingKey(new Date())]}</h2>
      {!studentId && <LoginRequired messageKey="common_sign_in_required_feature" onLogin={onLogin} />}
      {/* One key for the signed-in student's sections: sibling keys must differ, or React duplicates them. */}
      {studentId && (
        <Fragment key={studentId}>
          <HomeCourseCards />
          <HomeAssignments />
          <AssignmentMarkConflictAlert />
        </Fragment>
      )}
    </div>
  );
}
