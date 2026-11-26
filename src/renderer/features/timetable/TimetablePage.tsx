import { useEffect, useState } from "react";
import type { CachedTimetable, TimetableRefresh } from "../../../shared/timetable";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { NoNetworkNotice, SyncControls } from "../../components/SyncControls";
import { useMessages } from "../../localization";
import { TimetableGrid } from "./TimetableGrid";
import { useCourseChanges } from "./useCourseChanges";
import "./timetable.css";

export function TimetablePage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return <SignedInTimetable key={studentId} />;
  return <LoginRequired messageKey="class_table_sign_in_required_message" onLogin={onLogin} />;
}

function SignedInTimetable() {
  const messages = useMessages();
  const [snapshot, setSnapshot] = useState<CachedTimetable>();
  const [problem, setProblem] = useState<Exclude<TimetableRefresh["status"], "updated">>();
  const [refreshing, setRefreshing] = useState(true);
  const [requestNumber, setRequestNumber] = useState(0);
  const changes = useCourseChanges(requestNumber);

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
          </div>
        )}
        {problem === "offline" && <NoNetworkNotice />}
        <SyncControls
          lastUpdatedAt={snapshot?.lastUpdatedAt}
          isRefreshing={refreshing}
          failed={problem !== undefined}
          onRefresh={refresh}
        />
      </div>
      {problem === "unavailable" && (
        <p className="timetable-message" role="alert">
          {messages.course_moodle_refresh_failed}
        </p>
      )}
      {snapshot && <TimetableGrid
        courses={snapshot.data.courses}
        changes={changes?.term === snapshot.data.semester ? changes.changes : undefined}
      />}
    </div>
  );
}
