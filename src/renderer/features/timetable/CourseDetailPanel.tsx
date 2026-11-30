import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, FileText } from "lucide-react";
import type { CourseMoodleAssignment } from "../../../shared/assignments";
import { MoodleAssignmentList } from "./MoodleAssignmentList";
import { useMoodleAutoRefresh } from "./useMoodleAutoRefresh";
import type { CourseSyllabus } from "../../../shared/course-syllabus";
import { useLocalization } from "../../localization";
import { refreshAssignments } from "../../window-return";
import { CourseSyllabusView } from "./CourseSyllabusView";

export function CourseDetailPanel({ semester, courseNo, showsMoodle, name, color, onClose, children }: {
  showsMoodle: boolean;
  semester: string;
  courseNo: string;
  children?: ReactNode;
  name: string;
  color?: string;
  onClose: () => void;
}) {
  const { messages } = useLocalization();
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [assignments, setAssignments] = useState<CourseMoodleAssignment[]>([]);
  const lastAssignmentRefresh = useRef(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  useEffect(() => {
    if (!showsMoodle) return;
    let active = true;
    async function load() {
      const check = () => window.tigerDuck.hasMoodleCourse(semester, courseNo);
      const cached = await check();
      if (!active) return;
      setHasMoodleCourse(cached);
      await refreshAssignments();
      if (!active) return;
      const available = await check();
      if (!active) return;
      setHasMoodleCourse(available);
      if (available) {
        const items = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if (active) {
          lastAssignmentRefresh.current = Date.now();
          setAssignments(items);
        }
      }
    }
    void load().catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments">();
  const refreshList = useCallback(async (signal: AbortSignal) => {
    try {
      // The course list reads submission status from the current assignment snapshot.
      const result = await refreshAssignments();
      if (signal.aborted) return;
      if ("error" in result) {
        setRefreshFailed(true);
        return;
      }
      const items = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
      if (signal.aborted) return;
      setAssignments(items);
      setRefreshFailed(false);
    } catch {
      if (!signal.aborted) setRefreshFailed(true);
    }
  }, [semester, courseNo]);
  useMoodleAutoRefresh(page === "assignments", 60_000, lastAssignmentRefresh, refreshList);
  const assignmentsEntry = useRef<HTMLButtonElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    void window.tigerDuck.getCourseSyllabus(semester, courseNo).then(result => {
      if (active) setSyllabus(result);
    }).catch(() => {});
    return () => { active = false; };
  }, [courseNo, semester]);
  function returnToDetails() {
    const origin = page === "assignments" ? assignmentsEntry : entry;
    setPage(undefined);
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => { if (page) back.current?.focus(); }, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{page === "syllabus" ? messages.course_detail_syllabus : messages.course_detail_assignments_label}</h2>
        {page === "assignments" ? <>
          {refreshFailed && <p role="alert">{messages.course_moodle_refresh_failed}</p>}
          <MoodleAssignmentList items={assignments} />
        </> : syllabus && <CourseSyllabusView syllabus={syllabus} />}
      </> : <>
        <header className="course-detail-heading">
          <h2 id="course-detail-title">{name}</h2>
          {syllabus && <button type="button" ref={entry} onClick={() => setPage("syllabus")}
            aria-label={messages.course_detail_syllabus} title={messages.course_detail_syllabus}>
            <FileText aria-hidden="true" />
          </button>}
          {showsMoodle && hasMoodleCourse && <button type="button"
            aria-label={messages.a11y_course_detail_open_moodle} title={messages.a11y_course_detail_open_moodle}
            onClick={() => void window.tigerDuck.openMoodleCourse(semester, courseNo).catch(() => {})}>
            <ExternalLink aria-hidden="true" />
          </button>}
        </header>
        <hr style={{ backgroundColor: color }} />
        {children}
        {showsMoodle && hasMoodleCourse && assignments.length > 0 &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            <button type="button" ref={assignmentsEntry} onClick={() => setPage("assignments")}>
              <FileText size={18} aria-hidden="true" />
              <span>{messages.course_detail_assignments_label}</span>
              <span>{assignments.length}</span>
            </button>
          </section>}
      </>}
    </dialog>
  );
}
