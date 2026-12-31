import { useCourseDisplayName } from "./course-display-name";
import { createPortal } from "react-dom";
import { LoaderCircle, Pause, Snowflake } from "lucide-react";
import { assignCourseColors } from "../../../shared/course-palette";
import { compareScoreTerms } from "../../../shared/score-history";
import { useCallback, useEffect, useRef, useState } from "react";
import { customCourseName, courseLanguage, courseOverrideKey, type CourseOverrides } from "../../../shared/course-overrides";
import { penPalDefaultNickname, penPalVisibility, type CachedTimetable, type ImportedTimetable, type TimetableRefresh } from "../../../shared/timetable";
import { ContextMenu, type ContextMenuPosition } from "../../components/ContextMenu";
import { LoginRequired, type SchoolPageProps, SchoolSessionExpiredPrompt } from "../../components/LoginRequired";
import { useGlobalRefresh } from "../../global-refresh";
import { formatMessage, useLocalization } from "../../localization";
import { CourseOverrideDialog } from "./CourseOverrideDialog";
import { CourseDetailPanel } from "./CourseDetailPanel";
import { CourseEnrollmentRows } from "./CourseEnrollmentRows";
import { CourseCopyRows } from "./CourseCopyRows";
import { AddCourse } from "./AddCourse";
import { TimetableShare } from "./TimetableShare";
import { CourseAssignments } from "./CourseAssignments";
import { TimetableImageImport } from "./TimetableImageImport";
import { PersonActions } from "./PersonActions";
import { CourseMeetingCards } from "./CourseMeetingCards";
import { TimetableGrid, type SelectedMeeting } from "./TimetableGrid";
import { useCourseChanges } from "./useCourseChanges";
import "./timetable.css";

type TimetablePageProps = { shareLink?: { id: string; code: string }; subtitleHost?: HTMLDivElement | null };

// Mac `semester(keeping:)`: the semester being viewed if they have it, otherwise their newest.
// Someone with no semesters keeps the viewed one.
function semesterKeeping(entry: ImportedTimetable | undefined, viewing: string | undefined) {
  const semesters = entry?.terms.map(term => term.semester) ?? [];
  return viewing && semesters.includes(viewing) ? viewing
    : semesters.sort(compareScoreTerms).at(-1) ?? viewing;
}

export function TimetablePage({ studentId, ...props }: SchoolPageProps & TimetablePageProps) {
  const { onLogin } = props;
  if (studentId) return <SignedInTimetable key={studentId} studentId={studentId} {...props} />;
  return <LoginRequired messageKey="class_table_sign_in_required_message" onLogin={onLogin} />;
}

function SignedInTimetable({ onLogin, studentId, shareLink, subtitleHost }: TimetablePageProps & Pick<SchoolPageProps, "onLogin"> & { studentId: string }) {
  const { locale, messages } = useLocalization();
  const language = courseLanguage(locale);
  const displayName = useCourseDisplayName(language);
  const [people, setPeople] = useState<ImportedTimetable[]>([]);
  // The student's own synced nickname (#219); empty falls back to the student ID, as on Mac.
  const [ownNickname, setOwnNickname] = useState("");
  const ownName = ownNickname || studentId;
  const [personId, setPersonId] = useState("");
  const [personMenu, setPersonMenu] = useState<ContextMenuPosition>();
  const imagePicker = useRef<HTMLInputElement>(null);
  // The shown person's semester (Mac `currentSemester`), by name so a refreshed table cannot move it.
  const [personSemester, setPersonSemester] = useState<string>();
  // The shown person had no semesters when chosen, so theirs is still to be picked.
  const [awaitingTerms, setAwaitingTerms] = useState(false);
  const person = people.find(entry => entry.id === personId);
  const imported = person?.terms.find(term => term.semester === personSemester);
  const [current, setSnapshot] = useState<CachedTimetable>();
  const [picked, setPicked] = useState<string>();
  const [history, setHistory] = useState<TimetableRefresh>();
  const [historyProblem, setHistoryProblem] = useState<TimetableRefresh["status"]>();
  const [menu, setMenu] = useState<ContextMenuPosition>();
  const [options, setOptions] = useState<string[]>([]);
  const isHistorical = !!picked && picked !== current?.data.semester;
  const snapshot = isHistorical
    ? history?.status === "updated" && history.snapshot.data.semester === picked ? history.snapshot : undefined
    : current;
  const [currentProblem, setProblem] = useState<Exclude<TimetableRefresh["status"], "updated">>();
  const [currentLoading, setCurrentLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  // A shown person never falls back to the own table: a missing term is empty (Mac
  // `shownPerson.courses(in:)`), corrected only by unpairing back to the own table.
  const displayed = person ? imported : snapshot?.data;
  const missingPersonTerm = !!person && !imported;
  // Empty for the first load, then a global refresh's class table.
  const [refresh, setRefresh] = useState<{ timetable?: Promise<TimetableRefresh> }>({});
  const changes = useCourseChanges(snapshot?.data, people);
  const displayedChanges = changes && changes.term === displayed?.semester ? changes.changes : undefined;
  const [overrides, setOverrides] = useState<CourseOverrides>();
  const [overridesFailed, setOverridesFailed] = useState(false);
  const [overrideRequest, setOverrideRequest] = useState(0);
  const [selection, setSelection] = useState<{ semester: string; courseNo: string; meeting?: SelectedMeeting; mode: "detail" | "rename" | "color" }>();

  const [peopleRevision, setPeopleRevision] = useState(0);
  useEffect(() => {
    const unsubscribe = window.tigerDuck.onPenPalsSynced(() => setPeopleRevision(revision => revision + 1));
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getImportedTimetables().then(saved => {
      // Pen pals are authoritative from the backend cache: a revoked pairing leaves the list.
      // Share-code copies keep the merge tolerance for an import still landing.
      if (active) setPeople(current => [...saved,
        ...current.filter(entry => !entry.penPal && !saved.some(p => p.id === entry.id))]);
    }).catch(() => {});
    void window.tigerDuck.getOwnNickname().then(name => {
      if (active) setOwnNickname(name);
    }).catch(() => {});
    return () => { active = false; };
  }, [refresh, peopleRevision]);

  // Sharing revoked or a course dropped: fall back to the own table and close its details.
  useEffect(() => {
    if (personId && !people.some(entry => entry.id === personId)) {
      setPersonId("");
      setAwaitingTerms(false);
      setSelection(undefined);
    }
  }, [people, personId]);

  // A pen pal chosen before their first class table arrives gets a semester when it does. Only
  // then: a shown semester that a refresh removes stays blank for the student to pick another.
  useEffect(() => {
    if (!awaitingTerms || !person?.terms.length) return;
    setPersonSemester(semesterKeeping(person, personSemester));
    setAwaitingTerms(false);
  }, [awaitingTerms, person, personSemester]);

  useEffect(() => {
    if (!selection) return;
    if (person && (!imported || (displayed && selection.semester !== displayed.semester))) {
      setSelection(undefined);
    } else if (displayed && selection.semester === displayed.semester &&
        !displayed.courses.some(course => course.courseNo === selection.courseNo)) {
      setSelection(undefined);
    }
  }, [displayed, selection, person, imported]);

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
      else if (result.status !== "sign-in-failed") setProblem(result.status);
      setCurrentLoading(false);
    }
    void loadTimetable();
    return () => { active = false; };
  }, [refresh]);

  useGlobalRefresh(useCallback(({ timetable }) => {
    setCurrentLoading(true);
    setProblem(undefined);
    setRefresh({ timetable });
    // Refresh already wakes a waiting transcript. Keep that load through the course lookups,
    // even if the transcript itself finishes before the next render.
    if (isHistorical && !historyLoading) setHistoryRefresh(previous => previous + 1);
  }, [isHistorical, historyLoading]));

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
    setHistoryLoading(true);
    setHistoryProblem(undefined);
    void window.tigerDuck.historicalTimetable(picked).catch((): TimetableRefresh => ({ status: "unavailable" }))
      .then((result) => {
        if (active) {
          setHistory(previous => result.status !== "updated" && previous?.status === "updated" &&
            previous.snapshot.data.semester === picked ? previous : result);
          if (result.status !== "sign-in-failed") setHistoryProblem(result.status);
          setHistoryLoading(false);
        }
      });
    return () => { active = false; };
  }, [picked, isHistorical, historyRefresh, language]);

  const loading = !person && (isHistorical ? !history || historyLoading : currentLoading);
  const problem = isHistorical ? historyProblem : currentProblem;
  const showLoading = loading && !displayed?.courses.length;
  const showGrid = displayed && !showLoading &&
    (displayed.courses.length > 0 || person || !problem || problem === "updated");
  const semester = displayed?.semester;
  const loadingSemester = picked ?? semester;
  const selectedCourse = semester === selection?.semester
    ? displayed?.courses.find((course) => course.courseNo === selection?.courseNo)
    : undefined;
  const selectedOverride = !person && selection ? overrides?.[courseOverrideKey(selection.semester, selection.courseNo)] : undefined;
  const ownerColors = person?.penPal && displayed
    ? Object.fromEntries(Object.entries(person.penPal.colors[displayed.semester] ?? {})
      .flatMap(([courseNo, color]) => color ? [[courseNo, color] as const] : []))
    : undefined;
  const colors = assignCourseColors(displayed?.courses ?? [], person ? ownerColors : snapshot?.courseColors);

  function showPerson(entry: ImportedTimetable | undefined) {
    const viewing = person ? personSemester : picked ?? current?.data.semester;
    setPersonId(entry?.id ?? "");
    setPersonSemester(semesterKeeping(entry, viewing));
    setAwaitingTerms(!!entry && !entry.terms.length);
    setSelection(undefined);
  }

  function personEntry(id: string, label: string) {
    const entry = people.find(candidate => candidate.id === id);
    const visibility = entry ? penPalVisibility(entry) : undefined;
    return {
      label, checked: id === personId,
      mark: visibility === "paused"
        ? <span data-pen-pal-mark="paused" aria-hidden="true"> <Pause size={12} /></span>
        : visibility === "frozen"
          ? <span data-pen-pal-mark="frozen" aria-hidden="true"> <Snowflake size={12} /></span>
          : undefined,
      onSelect: () => showPerson(entry),
    };
  }

  return (
    <div className="timetable">
      {displayed && subtitleHost && createPortal(
        <p className="timetable-subtitle">{formatMessage(messages.desktop_class_table_subtitle_value,
          displayed.semester.replace(/^(.{3})(.)$/, "$1-$2"),
          String(displayed.courses.length),
          displayed.courses.reduce((sum, course) => sum + (course.enrollment?.credits ?? 0), 0)
            .toLocaleString(locale, { maximumFractionDigits: 2 }),
        )}</p>, subtitleHost)}
      <div className="timetable-toolbar">
        {people.length > 0 && <button type="button" aria-label={messages.a11y_class_table_switch}
          aria-description={person?.nickname ?? ownName} aria-haspopup="menu" aria-expanded={!!personMenu}
          onClick={event => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            setPersonMenu({ x: left, y: bottom });
          }}>{person?.nickname ?? ownName}</button>}
        {personMenu && <ContextMenu label={messages.a11y_class_table_switch} position={personMenu}
          onClose={() => setPersonMenu(undefined)} entries={[
            { label: messages.class_table_import, onSelect: () => imagePicker.current?.click() },
            "separator", personEntry("", ownName),
            // Mac `ClassTableSwitcherEntry.sections`: rotation with the user, then the
            // long-press section, then Other in its submenu.
            ...people.filter(p => (p.placement ?? "rotation") === "rotation")
              .map(p => personEntry(p.id, p.nickname)),
            ...(people.some(p => p.placement === "longPressMenu") ? ["separator" as const,
              ...people.filter(p => p.placement === "longPressMenu").map(p => personEntry(p.id, p.nickname))] : []),
            ...(people.some(p => p.placement === "other") ? [{
              label: messages.class_table_list_section_other,
              children: people.filter(p => p.placement === "other").map(p => personEntry(p.id, p.nickname)),
            }] : []),
          ]} />}
        {person && person.terms.length > (imported ? 1 : 0) ? <select aria-label={messages.class_table_semester_picker_label}
          value={imported ? person.terms.indexOf(imported) : -1} onChange={event => {
            setPersonSemester(person.terms[Number(event.target.value)].semester);
            setSelection(undefined);
          }}>
          {/* A missing term matches no option; without a blank one the next term would look picked. */}
          {!imported && <option value={-1} disabled hidden />}
          {/* Mac `ImportedPerson.semesters`: newest first. */}
          {person.terms.map((term, i) => ({ semester: term.semester, i }))
            .sort((a, b) => compareScoreTerms(b.semester, a.semester))
            .map(({ semester, i }) => <option value={i} key={semester}>{semester}</option>)}
        </select> : person ? (
          imported ? <span>{messages.class_table_semester_picker_label} {imported.semester}</span> : null
        ) : current && (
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
        {!person && snapshot && <AddCourse key={snapshot.data.semester} timetable={snapshot.data} allowUndo={!isHistorical}
          onAdd={updated => isHistorical ? setHistory({ status: "updated", snapshot: updated }) : setSnapshot(updated)} />}
        {!person && snapshot && <TimetableShare studentId={studentId} timetable={snapshot.data} />}
        <TimetableImageImport key={shareLink?.id} picker={imagePicker} shareCode={shareLink?.code} studentId={studentId} onImport={entry => {
          setPeople(current => current.some(person => person.id === entry.id)
            ? current.map(person => person.id === entry.id ? entry : person) : [...current, entry]);
          showPerson(entry);
        }}>
          {(openPicker, busy) => person && <PersonActions key={person.penPal?.pairingId ?? person.id} nickname={person.nickname}
            pairingId={person.penPal?.pairingId}
            defaultNickname={person.penPal ? penPalDefaultNickname(person) : undefined}
            openPicker={openPicker} busy={busy} onDelete={async () => {
              if (person.penPal) return window.tigerDuck.endPenPal(person.id);
              await window.tigerDuck.deleteImportedTimetable(person.id);
              setPeople(current => current.filter(entry => entry.id !== person.id));
              setPersonId(current => current === person.id ? "" : current);
            }} onRename={async draft => {
              const nickname = await window.tigerDuck.renameImportedTimetable(person.id, draft);
              setPeople(current => current.map(entry => entry.id === person.id ? { ...entry, nickname } : entry));
            }} />}
        </TimetableImageImport>
      </div>
      {!person && !loading && problem === "unavailable" && (
        <p className="timetable-message" role="alert">
          {messages.course_moodle_refresh_failed}
        </p>
      )}
      {!person && !loading && problem === "session-expired" && (
        <SchoolSessionExpiredPrompt className="timetable-message" onLogin={onLogin} />
      )}
      {!person && overridesFailed && (
        <div className="timetable-message">
          <span role="alert">{messages.bulletin_rules_load_failed}</span>{" "}
          <button type="button" onClick={() => {
            setOverridesFailed(false);
            setOverrideRequest((current) => current + 1);
          }}>{messages.action_retry}</button>
        </div>
      )}
      {showLoading && (
        <div className="timetable-placeholder" role="status">
          <LoaderCircle className="timetable-spinner" aria-hidden="true" />
          {formatMessage(messages.desktop_class_table_loading_value,
            loadingSemester?.replace(/^(.{3})(.)$/, "$1-$2") ?? messages.feature_class_table)}
        </div>
      )}
      {showGrid && (
        <TimetableGrid
          courses={displayed.courses}
          colors={colors}
          changes={displayedChanges}
          courseOverride={(courseNo) => person ? undefined : overrides?.[courseOverrideKey(displayed.semester, courseNo)]}
          language={language}
          colorOnly={isHistorical}
          onIgnore={!person && !isHistorical && overrides ? async (courseNo, ignoreAssignments) => {
            try {
              const semester = displayed.semester;
              const saved = await window.tigerDuck.saveCourseOverride(semester, courseNo, { ignoreAssignments });
              setOverrides(current => ({ ...current, [courseOverrideKey(semester, courseNo)]: saved }));
            } catch {
              setOverridesFailed(true);
            }
          } : undefined}
          onSelect={(courseNo, meeting) => setSelection({ semester: displayed.semester, courseNo, meeting, mode: "detail" })}
          onEdit={!person && overrides ? ((courseNo, mode) => {
            if (mode === "delete") {
              void window.tigerDuck.deleteCourse(displayed.semester, courseNo).catch(() => setProblem("unavailable"));
            } else setSelection({ semester: displayed.semester, courseNo, mode });
          }) : undefined}
        />
      )}
      {missingPersonTerm && (
        <TimetableGrid courses={[]} colors={{}} language={language}
          courseOverride={() => undefined} onSelect={() => {}} />
      )}
      {selection?.mode === "detail" && selectedCourse && (
        <CourseDetailPanel showsMoodle={!person} onLogin={onLogin}
          key={courseOverrideKey(selection.semester, selectedCourse.courseNo) + language}
          semester={selection.semester} courseNo={selectedCourse.courseNo}
          name={displayName(selectedCourse.schoolName, selectedOverride)}
          color={selectedOverride?.color?.value ?? colors[selectedCourse.courseNo]}
          onClose={() => setSelection(undefined)}
        >
          <CourseMeetingCards course={selectedCourse} meeting={selection.meeting} changes={displayedChanges} />
          <CourseCopyRows course={selectedCourse} />
          {selectedCourse.enrollment && <CourseEnrollmentRows enrollment={selectedCourse.enrollment} />}
          {!person && overrides && !selectedOverride?.ignoreAssignments && (
            <CourseAssignments semester={selection.semester} courseNo={selectedCourse.courseNo} />
          )}
        </CourseDetailPanel>
      )}
      {selection && selection.mode !== "detail" && !person && selectedCourse && (
        <CourseOverrideDialog
          key={courseOverrideKey(selection.semester, selectedCourse.courseNo)}
          assignedColor={colors[selectedCourse.courseNo]}
          colorOnly={selection.mode === "color"}
          course={selectedCourse}
          name={customCourseName(selectedOverride, language)}
          color={selectedOverride?.color?.value ?? null}
          onClose={() => setSelection(undefined)}
          onSave={async (edit) => {
            const { semester, courseNo } = selection;
            const saved = await window.tigerDuck.saveCourseOverride(semester, courseNo, edit);
            setOverrides((current) => ({ ...current, [courseOverrideKey(semester, courseNo)]: saved }));
          }}
        />
      )}
    </div>
  );
}
