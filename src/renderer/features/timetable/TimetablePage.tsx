import { useCallback, useEffect, useState } from "react";
import { courseLanguage, courseOverrideKey, type CourseOverrides } from "../../../shared/course-overrides";
import type { CachedTimetable, TimetableRefresh } from "../../../shared/timetable";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useGlobalRefresh } from "../../global-refresh";
import { useLocalization } from "../../localization";
import { CourseOverrideDialog } from "./CourseOverrideDialog";
import { CourseDetailPanel } from "./CourseDetailPanel";
import { TimetableShare } from "./TimetableShare";
import { CourseAssignments } from "./CourseAssignments";
import { TimetableImageImport } from "./TimetableImageImport";
import { TimetableGrid } from "./TimetableGrid";
import { useCourseChanges } from "./useCourseChanges";
import "./timetable.css";

export function TimetablePage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return <SignedInTimetable key={studentId} studentId={studentId} onLogin={onLogin} />;
  return <LoginRequired messageKey="class_table_sign_in_required_message" onLogin={onLogin} />;
}

function SignedInTimetable({ onLogin, studentId }: Pick<SchoolPageProps, "onLogin"> & { studentId: string }) {
  const { locale, messages } = useLocalization();
  const language = courseLanguage(locale);
  const [snapshot, setSnapshot] = useState<CachedTimetable>();
  const [problem, setProblem] = useState<Exclude<TimetableRefresh["status"], "updated">>();
  // Empty for the first load, then a global refresh's class table.
  const [refresh, setRefresh] = useState<{ timetable?: Promise<TimetableRefresh> }>({});
  const changes = useCourseChanges();
  const [overrides, setOverrides] = useState<CourseOverrides>();
  const [overridesFailed, setOverridesFailed] = useState(false);
  const [overrideRequest, setOverrideRequest] = useState(0);
  const [selection, setSelection] = useState<{ semester: string; courseNo: string; mode: "detail" | "edit" }>();

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getCourseOverrides().then(
      (result) => { if (active) setOverrides(result); },
      () => { if (active) setOverridesFailed(true); },
    );
    return () => { active = false; };
  }, [overrideRequest]);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.tigerDuck.onCoursesSynced(() => {
      void Promise.all([window.tigerDuck.getCachedTimetable(), window.tigerDuck.getCourseOverrides()])
        .then(([cached, courses]) => {
          if (!active) return;
          if (cached) setSnapshot(cached);
          setOverrides(courses);
        }).catch(() => {});
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadTimetable() {
      const cached = await window.tigerDuck.getCachedTimetable().catch(() => undefined);
      if (!active) return;
      if (cached) setSnapshot(cached);
      const result = await (refresh.timetable ?? window.tigerDuck.refreshTimetable())
        .catch((): TimetableRefresh => ({ status: "unavailable" }));
      if (!active) return;
      if (result.status === "updated") setSnapshot(result.snapshot);
      else setProblem(result.status);
    }
    void loadTimetable();
    return () => { active = false; };
  }, [refresh]);

  useGlobalRefresh(useCallback(({ timetable }) => {
    setProblem(undefined);
    setRefresh({ timetable });
  }, []));

  const semester = snapshot?.data.semester;
  const selectedCourse = semester === selection?.semester
    ? snapshot?.data.courses.find((course) => course.courseNo === selection?.courseNo)
    : undefined;
  const selectedOverride = selection && overrides?.[courseOverrideKey(selection.semester, selection.courseNo)];

  return (
    <div className="timetable">
      <div className="timetable-toolbar">
        {snapshot && (
          <div className="timetable-metadata">
            <span>{messages.class_table_semester_picker_label} {snapshot.data.semester}</span>
          </div>
        )}
        {snapshot && <TimetableShare studentId={studentId} timetable={snapshot.data} />}
        <TimetableImageImport studentId={studentId} />
      </div>
      {problem === "unavailable" && (
        <p className="timetable-message" role="alert">
          {messages.course_moodle_refresh_failed}
        </p>
      )}
      {problem === "session-expired" && (
        <p className="timetable-message" role="alert">
          {messages.error_session_expired}{" "}
          <button type="button" onClick={onLogin}>{messages.action_sign_in_again}</button>
        </p>
      )}
      {overridesFailed && (
        <div className="timetable-message">
          <span role="alert">{messages.bulletin_rules_load_failed}</span>{" "}
          <button type="button" onClick={() => {
            setOverridesFailed(false);
            setOverrideRequest((current) => current + 1);
          }}>{messages.action_retry}</button>
        </div>
      )}
      {snapshot && (
        <TimetableGrid
          courses={snapshot.data.courses}
          changes={changes?.term === snapshot.data.semester ? changes.changes : undefined}
          courseOverride={(courseNo) => overrides?.[courseOverrideKey(snapshot.data.semester, courseNo)]}
          language={language}
          onSelect={(courseNo) => setSelection({ semester: snapshot.data.semester, courseNo, mode: "detail" })}
          onEdit={overrides && ((courseNo) => setSelection({ semester: snapshot.data.semester, courseNo, mode: "edit" }))}
        />
      )}
      {selection?.mode === "detail" && selectedCourse && (
        <CourseDetailPanel
          name={selectedOverride?.names[language]?.value ?? selectedCourse.schoolName}
          color={selectedOverride?.color?.value ?? undefined}
          onClose={() => setSelection(undefined)}
        >
          {overrides && !selectedOverride?.ignoreAssignments && (
            <CourseAssignments semester={selection.semester} courseNo={selectedCourse.courseNo} />
          )}
        </CourseDetailPanel>
      )}
      {selection?.mode === "edit" && selectedCourse && (
        <CourseOverrideDialog
          key={courseOverrideKey(selection.semester, selectedCourse.courseNo)}
          course={selectedCourse}
          name={selectedOverride?.names[language]?.value ?? null}
          color={selectedOverride?.color?.value ?? null}
          onClose={() => setSelection(undefined)}
          onSave={async (edit) => {
            const { semester, courseNo } = selection;
            const saved = await window.tigerDuck.saveCourseOverride(semester, courseNo, edit);
            setOverrides((current) => ({ ...current, [courseOverrideKey(semester, courseNo)]: saved }));
            setSelection(undefined);
          }}
        />
      )}
    </div>
  );
}
