import { useCallback, useEffect, useState } from "react";
import { courseLanguage, courseOverrideKey, type CourseOverrides } from "../../../shared/course-overrides";
import type { CachedTimetable, TimetableRefresh } from "../../../shared/timetable";
import { ContextMenu, type ContextMenuPosition } from "../../components/ContextMenu";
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
  const [current, setSnapshot] = useState<CachedTimetable>();
  const [picked, setPicked] = useState<string>();
  const [history, setHistory] = useState<TimetableRefresh>();
  const [menu, setMenu] = useState<ContextMenuPosition>();
  const [options, setOptions] = useState<string[]>([]);
  const isHistorical = !!picked && picked !== current?.data.semester;
  const snapshot = isHistorical
    ? history?.status === "updated" && history.snapshot.data.semester === picked ? history.snapshot : undefined
    : current;
  const [currentProblem, setProblem] = useState<Exclude<TimetableRefresh["status"], "updated">>();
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

  useEffect(() => {
    if (!menu) return;
    let active = true;
    void window.tigerDuck.timetableSemesters().then((terms) => {
      if (active) setOptions(terms);
    }).catch(() => {});
    return () => { active = false; };
  }, [menu]);

  useEffect(() => {
    if (!picked || !isHistorical) return;
    let active = true;
    void window.tigerDuck.historicalTimetable(picked).catch((): TimetableRefresh => ({ status: "unavailable" }))
      .then((result) => { if (active) setHistory(result); });
    return () => { active = false; };
  }, [picked, isHistorical, refresh, language]);

  const problem = isHistorical ? history?.status : currentProblem;
  const semester = snapshot?.data.semester;
  const selectedCourse = semester === selection?.semester
    ? snapshot?.data.courses.find((course) => course.courseNo === selection?.courseNo)
    : undefined;
  const selectedOverride = selection && overrides?.[courseOverrideKey(selection.semester, selection.courseNo)];

  return (
    <div className="timetable">
      <div className="timetable-toolbar">
        {current && (
          <div className="timetable-metadata">
            <button type="button" aria-haspopup="menu" aria-expanded={!!menu} onClick={(event) => {
              const { left, bottom } = event.currentTarget.getBoundingClientRect();
              setMenu({ x: left, y: bottom });
            }}>{messages.class_table_semester_picker_label} {picked ?? current.data.semester}</button>
            {menu && <ContextMenu label={messages.class_table_semester_picker_label} position={menu}
              entries={[...new Set([...options, current.data.semester])].map((term) => ({
                label: term,
                onSelect: () => {
                  if (term === (picked ?? current.data.semester)) return;
                  setSelection(undefined);
                  setHistory(undefined);
                  setPicked(term === current.data.semester ? undefined : term);
                },
              }))} onClose={() => setMenu(undefined)} />}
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
          colorOnly={isHistorical}
          onEdit={overrides ? ((courseNo) => setSelection({ semester: snapshot.data.semester, courseNo, mode: "edit" })) : undefined}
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
          colorOnly={isHistorical}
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
