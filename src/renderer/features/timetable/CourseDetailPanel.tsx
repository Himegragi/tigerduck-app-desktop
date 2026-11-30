import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, FileText, Users } from "lucide-react";
import type { CourseMember } from "../../../shared/course-members";
import { MoodleMemberList } from "./MoodleMemberList";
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
  const [refreshError, setRefreshError] = useState<AssignmentError>();
  const [memberError, setMemberError] = useState<AssignmentError>();
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [assignments, setAssignments] = useState<CourseMoodleAssignment[]>([]);
  const [members, setMembers] = useState<CourseMember[]>();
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
  useEffect(() => {
    if (!showsMoodle || !hasMoodleCourse) return;
    let active = true;
    void window.tigerDuck.getCourseMembers(semester, courseNo).then(result => {
      if (active && "items" in result) setMembers(result.items);
    }).catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle, hasMoodleCourse]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments" | "members">();
  const membersEntry = useRef<HTMLButtonElement>(null);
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
  const refreshingAssignments = useRef(false);
  const refreshingMembers = useRef(false);
  async function refreshMemberList() {
    if (refreshingMembers.current) return;
    refreshingMembers.current = true;
    try {
      const result = await window.tigerDuck.getCourseMembers(semester, courseNo);
      if ("error" in result) setMemberError(result.error);
      else {
        setMembers(result.items);
        setMemberError(undefined);
      }
    } catch {
      setMemberError("unavailable");
    } finally {
      refreshingMembers.current = false;
    }
  }
  async function refreshAssignmentList() {
    if (refreshingAssignments.current) return;
    refreshingAssignments.current = true;
    try {
      const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
      if ("error" in result) {
        setRefreshError(result.error);
      } else {
        setAssignments(result.items);
        setRefreshError(undefined);
      }
    } catch {
      setRefreshError("unavailable");
    } finally {
      refreshingAssignments.current = false;
    }
  }
  function returnToDetails() {
    const origin = page === "assignments" ? assignmentsEntry : page === "members" ? membersEntry : entry;
    setPage(undefined);
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => { if (page) back.current?.focus(); }, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const error = page === "members" ? memberError : page === "assignments" ? refreshError : undefined;
  const pageTitles = { syllabus: messages.course_detail_syllabus, members: messages.course_detail_members_label,
    assignments: messages.course_detail_assignments_label };
  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if ((page !== "assignments" && page !== "members") || event.key.toLowerCase() !== "r" || !event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) void (page === "members" ? refreshMemberList() : refreshAssignmentList());
    }} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{pageTitles[page]}</h2>
        {error && <p role="alert">{{
          unreachable: messages.error_network_unavailable,
          "session-expired": messages.error_session_expired,
          unavailable: messages.error_invalid_server_response,
        }[error]}</p>}
        {page === "members" && members && <MoodleMemberList members={members} />}
        {page === "assignments" && <MoodleAssignmentList items={assignments} />}
        {page === "syllabus" && syllabus && <CourseSyllabusView syllabus={syllabus} />}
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
        {showsMoodle && hasMoodleCourse && (assignments.length > 0 || members !== undefined) &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            {assignments.length > 0 && <button type="button" ref={assignmentsEntry} onClick={() => setPage("assignments")}>
              <FileText size={18} aria-hidden="true" />
              <span>{messages.course_detail_assignments_label}</span>
              <span>{assignments.length}</span>
            </button>}
            {members && <button type="button" ref={membersEntry} onClick={() => setPage("members")}>
              <Users size={18} aria-hidden="true" />
              <span>{messages.course_detail_members_label}</span>
              <span>{members.length}</span>
            </button>}
          </section>}
      </>}
    </dialog>
  );
}
