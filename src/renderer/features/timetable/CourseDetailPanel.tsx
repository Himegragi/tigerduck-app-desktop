import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, FileText, GraduationCap } from "lucide-react";
import type { MoodleGradeReport } from "../../../shared/moodle-grades";
import { MoodleGrades } from "./MoodleGrades";
import type { AssignmentError, CourseMoodleAssignment } from "../../../shared/assignments";
import { MoodleAssignmentList } from "./MoodleAssignmentList";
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
  const [refreshError, setRefreshError] = useState<{ target: "assignments" | "grades"; error: AssignmentError }>();
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [assignments, setAssignments] = useState<CourseMoodleAssignment[]>([]);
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
        if (active && "items" in result) setAssignments(result.items);
      }
    }
    void load().catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle]);
  const [grades, setGrades] = useState<MoodleGradeReport>();
  useEffect(() => {
    if (!showsMoodle || !hasMoodleCourse) return;
    let active = true;
    void window.tigerDuck.getCourseMoodleGrades(semester, courseNo).then(report => {
      if (active && "items" in report) setGrades(report);
    }).catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, hasMoodleCourse, showsMoodle]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments" | "grades">();
  const gradesEntry = useRef<HTMLButtonElement>(null);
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
  const refreshing = useRef(new Set<"assignments" | "grades">());
  async function refreshPage(target: "assignments" | "grades") {
    if (refreshing.current.has(target)) return;
    refreshing.current.add(target);
    try {
      if (target === "grades") {
        const result = await window.tigerDuck.getCourseMoodleGrades(semester, courseNo);
        if ("error" in result) setRefreshError({ target, error: result.error });
        else {
          setGrades(result);
          setRefreshError(undefined);
        }
      } else {
        const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if ("error" in result) setRefreshError({ target, error: result.error });
        else {
          setAssignments(result.items);
          setRefreshError(undefined);
        }
      }
    } catch {
      setRefreshError({ target, error: "unavailable" });
    } finally {
      refreshing.current.delete(target);
    }
  }
  function returnToDetails() {
    const origin = page === "grades" ? gradesEntry : page === "assignments" ? assignmentsEntry : entry;
    setPage(undefined);
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => { if (page) back.current?.focus(); }, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const pageTitles = {
    syllabus: messages.course_detail_syllabus,
    assignments: messages.course_detail_assignments_label,
    grades: `${messages.calendar_source_moodle} ${messages.course_detail_moodle_grades_label}`,
  };
  const gradeCount = grades?.items.length ?? 0;
  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if ((page !== "assignments" && page !== "grades") || event.key.toLowerCase() !== "r" || !event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) void refreshPage(page);
    }} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{pageTitles[page]}</h2>
        {refreshError?.target === page && <p role="alert">{{
          unreachable: messages.error_network_unavailable,
          "session-expired": messages.error_session_expired,
          unavailable: messages.error_invalid_server_response,
        }[refreshError.error]}</p>}
        {page === "assignments" && <MoodleAssignmentList items={assignments} />}
        {page === "syllabus" && syllabus && <CourseSyllabusView syllabus={syllabus} />}
        {page === "grades" && grades && <MoodleGrades report={grades} />}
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
        {showsMoodle && hasMoodleCourse && (assignments.length > 0 || gradeCount > 0) &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            {assignments.length > 0 && <button type="button" ref={assignmentsEntry} onClick={() => setPage("assignments")}>
              <FileText size={18} aria-hidden="true" />
              <span>{messages.course_detail_assignments_label}</span>
              <span>{assignments.length}</span>
            </button>}
            {gradeCount > 0 && <button type="button" ref={gradesEntry} onClick={() => setPage("grades")}>
              <GraduationCap size={18} aria-hidden="true" />
              <span>{messages.course_detail_moodle_grades_label}</span>
              <span>{gradeCount}</span>
            </button>}
          </section>}
      </>}
    </dialog>
  );
}
