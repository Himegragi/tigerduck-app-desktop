import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, FileText, MessagesSquare } from "lucide-react";
import type { CourseForum } from "../../../shared/course-forums";
import { ForumDiscussions } from "./ForumDiscussions";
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
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [forums, setForums] = useState<CourseForum[]>([]);
  const [forum, setForum] = useState<CourseForum>();
  const [discussionRefresh, setDiscussionRefresh] = useState(0);
  const [forumRefreshFailed, setForumRefreshFailed] = useState(false);
  const refreshingForums = useRef(false);
  const forumsEntry = useRef<HTMLButtonElement>(null);
  const selectedForumEntry = useRef<HTMLButtonElement>(null);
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
        void window.tigerDuck.getCourseForums(semester, courseNo).then(rows => {
          if (active) setForums(rows);
        }).catch(() => {});
        const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if (active && "items" in result) setAssignments(result.items);
      }
    }
    void load().catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments" | "forums" | "discussions">();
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
  async function refreshForums() {
    if (refreshingForums.current) return;
    refreshingForums.current = true;
    try {
      setForums(await window.tigerDuck.getCourseForums(semester, courseNo));
      setForumRefreshFailed(false);
    } catch {
      setForumRefreshFailed(true);
    } finally {
      refreshingForums.current = false;
    }
  }
  function returnToDetails() {
    if (page === "discussions" && forums.length > 1) {
      setPage("forums");
      requestAnimationFrame(() => selectedForumEntry.current?.focus());
      return;
    }
    const origin = page === "forums" || page === "discussions" ? forumsEntry : page === "assignments" ? assignmentsEntry : entry;
    setPage(undefined);
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => { if (page) back.current?.focus(); }, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function openForum(selected: CourseForum) {
    setForum(selected);
    setPage("discussions");
  }
  const titles = { syllabus: messages.course_detail_syllabus, assignments: messages.course_detail_assignments_label,
    forums: messages.course_detail_forums_label, discussions: forum?.name };

  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if (!page || page === "syllabus" || event.key.toLowerCase() !== "r" || !event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat) return;
      if (page === "forums") void refreshForums();
      else if (page === "discussions") setDiscussionRefresh(value => value + 1);
      else void refreshAssignmentList();
    }} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{titles[page]}</h2>
        {page === "assignments" && refreshError && <p role="alert">{{
          unreachable: messages.error_network_unavailable,
          "session-expired": messages.error_session_expired,
          unavailable: messages.error_invalid_server_response,
        }[refreshError]}</p>}
        {page === "assignments" && <MoodleAssignmentList items={assignments} />}
        {page === "syllabus" && syllabus && <CourseSyllabusView syllabus={syllabus} />}
        {page === "forums" && forumRefreshFailed && <p role="alert">{messages.error_invalid_server_response}</p>}
        {page === "forums" && <div className="course-assignments">{forums.map(item =>
          <button type="button" key={item.id} ref={item.id === forum?.id ? selectedForumEntry : undefined}
            onClick={() => openForum(item)}>
            <span>{item.name}{item.intro && <small>{item.intro}</small>}</span>
            <span>{item.count}</span>{item.unread && <small>{messages.bulletin_unread_dot_label}</small>}
          </button>)}</div>}
        {page === "discussions" && forum && <ForumDiscussions forumId={forum.id} refresh={discussionRefresh} />}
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
        {showsMoodle && hasMoodleCourse && (assignments.length > 0 || forums.length > 0) &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            {assignments.length > 0 && <button type="button" ref={assignmentsEntry} onClick={() => setPage("assignments")}>
              <FileText size={18} aria-hidden="true" />
              <span>{messages.course_detail_assignments_label}</span>
              <span>{assignments.length}</span>
            </button>}
            {forums.length > 0 && <button type="button" className="forum-entry" ref={forumsEntry}
              onClick={() => forums.length === 1 ? openForum(forums[0]) : setPage("forums")}>
              <MessagesSquare size={18} aria-hidden="true" />
              <span>{messages.course_detail_forums_label}</span>
              <span>{forums.reduce((total, item) => total + item.count, 0)}</span>
              {forums.some(item => item.unread) && <small>{messages.bulletin_unread_dot_label}</small>}
            </button>}
          </section>}
      </>}
    </dialog>
  );
}
