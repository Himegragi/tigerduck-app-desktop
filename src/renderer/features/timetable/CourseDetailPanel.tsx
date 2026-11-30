import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, FileText } from "lucide-react";
import type { AssignmentError, CourseMoodleAssignment } from "../../../shared/assignments";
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
  const [refreshError, setRefreshError] = useState<AssignmentError>();
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [assignments, setAssignments] = useState<CourseMoodleAssignment[]>([]);
  const lastAssignmentRefresh = useRef(0);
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
        const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if (active && "items" in result) {
          lastAssignmentRefresh.current = Date.now();
          setAssignments(result.items);
        }
      }
    }
    void load().catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments">();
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
  const refreshingAssignments = useRef<Promise<void> | undefined>(undefined);
  const refreshAssignmentList = useCallback((scheduled?: AbortSignal) => {
    async function load() {
      try {
        if (scheduled) {
          // The Mac foreground assignment refresh also updates submission statuses.
          const snapshot = await refreshAssignments();
          if (scheduled.aborted) return;
          if ("error" in snapshot) {
            setRefreshError(snapshot.error);
            return;
          }
        }
        const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if (scheduled?.aborted) return;
        if ("error" in result) setRefreshError(result.error);
        else {
          setAssignments(result.items);
          setRefreshError(undefined);
        }
      } catch {
        if (!scheduled?.aborted) setRefreshError("unavailable");
      } finally {
        if (!scheduled?.aborted) lastAssignmentRefresh.current = Date.now();
        refreshingAssignments.current = undefined;
      }
    }
    return refreshingAssignments.current ??= load();
  }, [courseNo, semester]);
  useMoodleAutoRefresh(page === "assignments", 60_000, lastAssignmentRefresh, refreshAssignmentList);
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
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if (page !== "assignments" || event.key.toLowerCase() !== "r" || !event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) void refreshAssignmentList();
    }} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{page === "syllabus" ? messages.course_detail_syllabus : messages.course_detail_assignments_label}</h2>
        {page === "assignments" && refreshError && <p role="alert">{{
          unreachable: messages.error_network_unavailable,
          "session-expired": messages.error_session_expired,
          unavailable: messages.error_invalid_server_response,
        }[refreshError]}</p>}
        {page === "assignments" ? <MoodleAssignmentList items={assignments} /> : syllabus && <CourseSyllabusView syllabus={syllabus} />}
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
