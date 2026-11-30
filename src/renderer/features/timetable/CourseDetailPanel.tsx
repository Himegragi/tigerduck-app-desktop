import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AssignmentError, CourseMoodleAssignment } from "../../../shared/assignments";
import { ExternalLink, FileText, Folder } from "lucide-react";
import type { CourseMaterialSection } from "../../../shared/course-materials";
import { CourseMaterials } from "./CourseMaterials";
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
  type ListPage = "assignments" | "materials";
  const [errors, setErrors] = useState<Partial<Record<ListPage, AssignmentError>>>({});
  const [hasMoodleCourse, setHasMoodleCourse] = useState(false);
  const [sections, setSections] = useState<CourseMaterialSection[]>([]);
  const [folderId, setFolderId] = useState<number>();
  const folder = folderId === undefined ? undefined : sections.flatMap(section => section.materials)
    .find(item => item.id === folderId && item.folderFiles);
  if (folderId !== undefined && !folder) setFolderId(undefined);
  const fileCount = sections.reduce((count, section) =>
    section.materials.reduce((total, item) => total + (item.folderFiles?.length ?? 1), count), 0);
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
        void window.tigerDuck.getCourseMaterials(semester, courseNo).then(result => {
          if (active && "sections" in result) setSections(result.sections);
        }).catch(() => {});
        const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if (active && "items" in result) setAssignments(result.items);
      }
    }
    void load().catch(() => {});
    return () => { active = false; };
  }, [semester, courseNo, showsMoodle]);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const [page, setPage] = useState<"syllabus" | "assignments" | "materials">();
  const filesEntry = useRef<HTMLButtonElement>(null);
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
  const refreshing = useRef(new Set<ListPage>());
  const refreshError = page && page !== "syllabus" ? errors[page] : undefined;
  async function refreshList(target: ListPage) {
    if (refreshing.current.has(target)) return;
    refreshing.current.add(target);
    let error: AssignmentError | undefined;
    try {
      if (target === "materials") {
        const result = await window.tigerDuck.getCourseMaterials(semester, courseNo);
        if ("sections" in result) setSections(result.sections);
        else error = result.error;
      } else {
        const result = await window.tigerDuck.getCourseMoodleAssignments(semester, courseNo);
        if ("items" in result) setAssignments(result.items);
        else error = result.error;
      }
    } catch {
      error = "unavailable";
    } finally {
      refreshing.current.delete(target);
      setErrors(previous => ({ ...previous, [target]: error }));
    }
  }
  function goBack() {
    if (folder) {
      setFolderId(undefined);
      requestAnimationFrame(() => document.getElementById(`course-folder-${folder.id}`)?.focus());
      return;
    }
    const origin = page === "materials" ? filesEntry : page === "assignments" ? assignmentsEntry : entry;
    setPage(undefined);
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => { if (page) back.current?.focus(); }, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if ((page !== "assignments" && page !== "materials") || event.key.toLowerCase() !== "r" || !event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat) void refreshList(page);
    }} onCancel={event => {
      if (page) { event.preventDefault(); goBack(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={goBack}>{messages.action_back}</button>
        <h2 id="course-detail-title">{folder?.name ?? (page === "materials" ? messages.course_detail_files_label : page === "syllabus" ? messages.course_detail_syllabus : messages.course_detail_assignments_label)}</h2>
        {refreshError && <p role="alert">{{
          unreachable: messages.error_network_unavailable,
          "session-expired": messages.error_session_expired,
          unavailable: messages.error_invalid_server_response,
        }[refreshError]}</p>}
        {folder?.folderFiles ? <ul className="course-material-list">
          {folder.folderFiles.map((file, index) => <li key={index}>{file}</li>)}
        </ul> : page === "materials" ? <CourseMaterials sections={sections} openFolder={id => {
          setFolderId(id);
          back.current?.focus();
        }} /> : page === "assignments" ? <MoodleAssignmentList items={assignments} /> : syllabus && <CourseSyllabusView syllabus={syllabus} />}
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
        {showsMoodle && hasMoodleCourse && (fileCount > 0 || assignments.length > 0) &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            {fileCount > 0 && <button type="button" ref={filesEntry} onClick={() => setPage("materials")}>
              <Folder size={18} aria-hidden="true" />
              <span>{messages.course_detail_files_label}</span>
              <span>{fileCount}</span>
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
