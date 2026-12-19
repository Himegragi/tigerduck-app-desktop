import { Fragment } from "react";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { AssignmentMarkConflictAlert } from "./AssignmentMarkConflictAlert";
import { HomeAssignments } from "./HomeAssignments";
import { HomeCourseCards } from "./HomeCourseCards";
import { HomeGreeting } from "./HomeGreeting";
import "./home.css";

export function HomePage({ studentId, onLogin }: SchoolPageProps) {
  return (
    <div className="home-page">
      <HomeGreeting />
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
