import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, FileText, Megaphone } from "lucide-react";
import type { AnnouncementSummary, CourseAnnouncement } from "../../../shared/course-announcements";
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
  const { messages, locale } = useLocalization();
  const [refreshError, setRefreshError] = useState<AssignmentError>();
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [summary, setSummary] = useState<AnnouncementSummary>();
  const [announcements, setAnnouncements] = useState<CourseAnnouncement[]>();
  const [announcement, setAnnouncement] = useState<CourseAnnouncement>();
  const [newsRevision, setNewsRevision] = useState(0);
  const [newsFailed, setNewsFailed] = useState(false);
  const announcementsEntry = useRef<HTMLButtonElement>(null);
  const articleOrigin = useRef<HTMLButtonElement>(null);
  const returningToList = useRef(false);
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
  useEffect(() => {
    if (!showsMoodle || !hasMoodleCourse) return;
    let active = true;
    void window.tigerDuck.getAnnouncementSummary(semester, courseNo).then(result => {
      if (active) setSummary(result);
    }).catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle, hasMoodleCourse]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments" | "announcements" | "article">();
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
  const showsNews = page === "announcements" || page === "article";
  useEffect(() => {
    if (!showsNews) return;
    let active = true;
    setNewsFailed(false);
    void window.tigerDuck.getCourseAnnouncements(semester, courseNo).then(items => {
      if (!active) return;
      setAnnouncements(items);
      setAnnouncement(current => items.find(item => item.id === current?.id) ?? current);
    }).catch(() => { if (active) setNewsFailed(true); });
    return () => { active = false; };
  }, [showsNews, newsRevision, semester, courseNo]);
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
  function returnToDetails() {
    if (page === "article") {
      returningToList.current = true;
      setPage("announcements");
      return;
    }
    const origin = page === "announcements" ? announcementsEntry : page === "assignments" ? assignmentsEntry : entry;
    setPage(undefined);
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => {
    if (returningToList.current) {
      returningToList.current = false;
      articleOrigin.current?.focus();
    } else if (page) back.current?.focus();
  }, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if ((!showsNews && page !== "assignments") || event.key.toLowerCase() !== "r" || !event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat) return;
      if (showsNews) setNewsRevision(value => value + 1);
      else void refreshAssignmentList();
    }} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{page === "syllabus" ? messages.course_detail_syllabus :
          page === "assignments" ? messages.course_detail_assignments_label :
          page === "article" ? announcement?.title : messages.feature_announcements}</h2>
        {page === "assignments" && refreshError && <p role="alert">{{
          unreachable: messages.error_network_unavailable,
          "session-expired": messages.error_session_expired,
          unavailable: messages.error_invalid_server_response,
        }[refreshError]}</p>}
        {page === "syllabus" && syllabus && <CourseSyllabusView syllabus={syllabus} />}
        {page === "assignments" && <MoodleAssignmentList items={assignments} />}
        {showsNews && newsFailed && <p role="alert">{messages.course_moodle_refresh_failed}</p>}
        {page === "announcements" && <div className="course-assignments">
          {!newsFailed && !announcements && <progress aria-label={messages.feature_announcements} />}
          {announcements?.map(item => <button key={item.id} type="button"
            ref={item.id === announcement?.id ? articleOrigin : undefined}
            onClick={() => { setAnnouncement(item); setPage("article"); }}>
            <Megaphone size={18} aria-hidden="true" />
            <span>{item.title}<small>{item.author}</small></span>
            {item.unread > 0 && <span className="course-unread" role="img" aria-label={messages.bulletin_unread_dot_label} />}
          </button>)}
        </div>}
        {page === "article" && announcement && <article className="course-announcement">
          <p>{announcement.author}</p>
          {announcement.created !== null && <time>{new Date(announcement.created).toLocaleString(locale)}</time>}
          <p>{announcement.body}</p>
        </article>}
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
        {showsMoodle && hasMoodleCourse && (summary || assignments.length > 0) &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            {summary && <button type="button" ref={announcementsEntry} onClick={() => setPage("announcements")}>
              <Megaphone size={18} aria-hidden="true" />
              <span>{messages.feature_announcements} {summary.unread > 0 &&
                <span className="course-unread" role="img" aria-label={messages.bulletin_unread_dot_label} />}</span>
              <span>{summary.count}</span>
            </button>}
            {assignments.length > 0 && <button type="button" ref={assignmentsEntry} onClick={() => setPage("assignments")}>
              <FileText size={18} aria-hidden="true" />
              <span>{messages.course_detail_assignments_label}</span>
              <span>{assignments.length}</span>
            </button>}
          </section>}
      </>}
    </dialog>
  );
}
