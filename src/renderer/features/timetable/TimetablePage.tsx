import { useEffect, useState } from "react";
import type { Timetable } from "../../../shared/timetable";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useMessages } from "../../localization";
import { TimetableGrid } from "./TimetableGrid";
import "./timetable.css";

export function TimetablePage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return <SignedInTimetable key={studentId} />;
  return <LoginRequired messageKey="class_table_sign_in_required_message" onLogin={onLogin} />;
}

function SignedInTimetable() {
  const messages = useMessages();
  const [timetable, setTimetable] = useState<Timetable>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.refreshTimetable().then((result) => {
      if (active) setTimetable(result);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, []);

  return (
    <section className="timetable">
      {timetable ? (
        <>
          <p className="timetable-semester">{messages.class_table_semester_picker_label} {timetable.semester}</p>
          <TimetableGrid courses={timetable.courses} />
        </>
      ) : (
        <p className="timetable-message" role={failed ? "alert" : undefined}>
          {failed ? messages.course_moodle_refresh_failed : messages.desktop_action_refreshing}
        </p>
      )}
    </section>
  );
}
