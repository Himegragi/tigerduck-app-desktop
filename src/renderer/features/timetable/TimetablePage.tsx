import { useEffect, useState } from "react";
import type { CachedTimetable, TimetableRefresh } from "../../../shared/timetable";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
import { TimetableGrid } from "./TimetableGrid";
import "./timetable.css";

export function TimetablePage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return <SignedInTimetable key={studentId} />;
  return <LoginRequired messageKey="class_table_sign_in_required_message" onLogin={onLogin} />;
}

function SignedInTimetable() {
  const { locale, messages } = useLocalization();
  const [snapshot, setSnapshot] = useState<CachedTimetable>();
  const [problem, setProblem] = useState<Exclude<TimetableRefresh["status"], "updated">>();
  const [refreshing, setRefreshing] = useState(true);
  const [requestNumber, setRequestNumber] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadTimetable() {
      const cached = await window.tigerDuck.getCachedTimetable().catch(() => undefined);
      if (!active) return;
      if (cached) setSnapshot(cached);
      const result = await window.tigerDuck.refreshTimetable()
        .catch((): TimetableRefresh => ({ status: "unavailable" }));
      if (!active) return;
      if (result.status === "updated") setSnapshot(result.snapshot);
      else setProblem(result.status);
      setRefreshing(false);
    }
    void loadTimetable();
    return () => { active = false; };
  }, [requestNumber]);

  function refresh() {
    setRefreshing(true);
    setProblem(undefined);
    setRequestNumber((current) => current + 1);
  }

  return (
    <div className="timetable">
      <div className="timetable-toolbar">
        {snapshot && (
          <div className="timetable-metadata">
            <span>{messages.class_table_semester_picker_label} {snapshot.data.semester}</span>
            <span>
              <span>{messages.sync_status_last_updated}</span>{" "}
              <time dateTime={snapshot.lastUpdatedAt}>
                {new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" })
                  .format(new Date(snapshot.lastUpdatedAt))}
              </time>
            </span>
          </div>
        )}
        <button className="school-button" type="button" onClick={refresh} disabled={refreshing}>
          {refreshing ? messages.desktop_action_refreshing : messages.desktop_action_refresh}
        </button>
      </div>
      {problem && (
        <p className="timetable-message" role="alert">
          {problem === "offline" ? messages.error_network_unavailable : messages.course_moodle_refresh_failed}
        </p>
      )}
      {snapshot && <TimetableGrid courses={snapshot.data.courses} />}
    </div>
  );
}
