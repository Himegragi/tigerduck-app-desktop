import { announcementSummary, summaryAfterView } from "../../../shared/course-announcements";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AssignmentError, CourseMoodleAssignment } from "../../../shared/assignments";
import { ExternalLink, FileText, Folder, Megaphone, Users, GraduationCap, MessagesSquare, TriangleAlert, WifiOff } from "lucide-react";
import type { CourseForum, ForumDiscussion, ForumPost } from "../../../shared/course-forums";
import { DiscussionPosts, ForumDiscussions } from "./ForumDiscussions";
import { MoodleGrades } from "./MoodleGrades";
import type { CourseMember } from "../../../shared/course-members";
import { MemberProfileView } from "./MemberProfileView";
import { MoodleMemberList } from "./MoodleMemberList";
import { isFresh, useMoodlePage } from "./useMoodlePage";
import type { AnnouncementSummary, CourseAnnouncement } from "../../../shared/course-announcements";
import type { CourseMaterialsPage } from "../../../shared/course-materials";
import type { MoodleGradeReport } from "../../../shared/moodle-grades";
import type { MemberProfile } from "../../../shared/course-members";
import type { MoodlePageResult, SavedMoodlePage } from "../../../shared/desktop-api";
import { CourseMaterials } from "./CourseMaterials";
import { useCourseDownloads } from "./CourseFileButton";
import { LinkedText } from "./LinkedText";
import { forgetPendingOpen } from "./forget-pending-open";
import { AttachmentRow } from "./MoodleRow";
import { MoodleAssignmentList } from "./MoodleAssignmentList";
import type { CourseSyllabus } from "../../../shared/course-syllabus";
import { useLocalization } from "../../localization";
import { moodleFailureMessage } from "./moodle-failure-message";
import { assignmentsDueOnReturn, refreshAssignments, useWindowReturn } from "../../window-return";
import { CourseSyllabusView } from "./CourseSyllabusView";
import { MoodleRefreshFailureNote } from "./MoodleRefreshFailureNote";
import { MoodleFirstLoadFailure } from "./MoodleFirstLoadFailure";

export function CourseDetailPanel({ semester, courseNo, showsMoodle, name, color, onClose, onLogin, children }: {
  showsMoodle: boolean;
  semester: string;
  courseNo: string;
  children?: ReactNode;
  name: string;
  color?: string;
  onClose: () => void;
  onLogin: () => void;
}) {
  const downloads = useCourseDownloads();
  const { messages, locale } = useLocalization();
  type Page = "syllabus" | "assignments" | "materials" | "grades" | "members" | "profile" | "announcements" | "article" | "forums" | "discussions" | "posts";
  const [page, setPage] = useState<Page>();
  const [available, setAvailable] = useState(false);
  const [ready, setReady] = useState(false);
  const [expired, setExpired] = useState(false);
  const [cached, setCached] = useState<CourseMoodleAssignment[]>([]);
  const [member, setMember] = useState<CourseMember>();
  const memberOrigin = useRef<HTMLButtonElement>(null);
  const [forum, setForum] = useState<CourseForum>();
  const [forumQuery, setForumQuery] = useState("");
  const [discussion, setDiscussion] = useState<ForumDiscussion>();
  const discussionOrigin = useRef<HTMLButtonElement>(null);
  const openRow = useRef(discussion);
  openRow.current = discussion;
  // The row the saved data was cleared under: what it holds of the thread is from before the clear.
  const [clearedRow, setClearedRow] = useState<ForumDiscussion>();
  const summaryDetails = useRef<HTMLDetailsElement>(null);
  const [articleId, setArticleId] = useState<number>();
  const api = window.tigerDuck;
  const announcementView = useRef<Promise<void>>(Promise.resolve());
  const announcementEdits = useRef<{ edited: AnnouncementSummary; pending: number } | undefined>(undefined);
  // Clearing the saved data also forgets which Moodle course this is, which reading the assignments
  // learns again. Registered before the pages' own listeners, so that their reads wait for it.
  const restoring = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => api.onMoodleCacheCleared(() => {
    setCached([]);
    setClearedRow(openRow.current);
    restoring.current = refreshAssignments().catch(() => {});
  }), [api]);
  // The refresh of every assignment that opening the course starts. It brings the submission statuses.
  const opening = useRef<Promise<unknown>>(Promise.resolve());
  const reads = useMemo(() => {
    const args = [semester, courseNo] as const;
    const restored = <T,>(read: () => Promise<T>) => async () => {
      await restoring.current;
      return read();
    };
    return {
      materials: restored(() => api.getCourseMaterials(...args)),
      members: restored(() => api.getCourseMembers(...args)),
      grades: restored(() => api.getCourseMoodleGrades(...args)),
      forums: restored(() => api.getCourseForums(...args)),
      news: restored(async () => {
        await announcementView.current;
        return api.getCourseAnnouncements(...args);
      }),
      newsCount: restored(async () => {
        await announcementView.current;
        return api.getAnnouncementSummary(...args);
      }),
      summary: restored(() => api.getCourseMoodleSummary(...args)),
      assignments: async (scheduled: boolean) => {
        await restoring.current;
        let error: AssignmentError | undefined;
        if (scheduled) {
          const refresh = await refreshAssignments();
          if ("error" in refresh) {
            if (!refresh.partial) return { error: refresh.error };
            error = refresh.error;
          }
        } else {
          // The opening read brings the submission statuses for the course list.
          await opening.current;
        }
        const result = await api.getCourseMoodleAssignments(...args);
        return "items" in result ? { data: result.items, error } : result;
      },
    };
  }, [api, semester, courseNo]);
  const saved = useMemo(() => {
    const of = <T,>(page: SavedMoodlePage) => () =>
      api.getSavedMoodlePage(page, semester, courseNo) as Promise<Pick<MoodlePageResult<T>, "data" | "snapshotAt">>;
    return {
      materials: of<CourseMaterialsPage>("materials"),
      members: of<CourseMember[]>("members"),
      grades: of<MoodleGradeReport>("grades"),
      forums: of<CourseForum[]>("forums"),
      news: async () => {
        await announcementView.current;
        return of<CourseAnnouncement[]>("news")();
      },
      newsCount: async () => {
        await announcementView.current;
        return of<AnnouncementSummary | null>("news-count")();
      },
      summary: of<string>("summary"),
      assignments: of<CourseMoodleAssignment[]>("assignments"),
    };
  }, [api, semester, courseNo]);
  useEffect(() => {
    if (!showsMoodle) return;
    let active = true;
    async function load() {
      // A saved copy that cannot be read must not stop the refresh.
      const items = await api.getCachedCourseMoodleAssignments(semester, courseNo).catch(() => []);
      if (!active) return;
      setCached(items);
      // What the course saved shows without waiting for Moodle.
      const known = await api.hasMoodleCourse(semester, courseNo);
      // A course opened again soon after its assignments were read does not read them all again.
      const copy = await saved.assignments().catch(() => undefined);
      if (!active) return;
      const refresh = known && isFresh(Date.parse(copy?.snapshotAt ?? "")) ? Promise.resolve({}) : refreshAssignments();
      opening.current = refresh.catch(() => {});
      if (known) { setAvailable(true); setReady(true); }
      const result = await refresh;
      if (!active) return;
      const found = await api.hasMoodleCourse(semester, courseNo);
      if (!active) return;
      setAvailable(found);
      setExpired("error" in result && result.error === "session-expired");
      setReady(found || "error" in result);
      if (!found && !("error" in result)) setCached([]);
    }
    void load().catch(() => {});
    return () => { active = false; };
  }, [api, semester, courseNo, showsMoodle, saved]);
  const showsNews = page === "announcements" || page === "article";
  const overview = ready && !page;
  const materialsPage = useMoodlePage(reads.materials, ready, overview || page === "materials",
    300_000, false, saved.materials);
  const gradesPage = useMoodlePage(reads.grades, ready, overview || page === "grades",
    300_000, false, saved.grades);
  // The profile's rows come from the member list, so the list keeps updating while a profile is open.
  const membersPage = useMoodlePage(reads.members, ready, overview || page === "members" || page === "profile",
    1_800_000, false, saved.members);
  const memberId = member?.id;
  const readProfile = useCallback(async () => {
    await restoring.current;
    return api.getMemberProfile(semester, courseNo, memberId!);
  }, [api, semester, courseNo, memberId]);
  const savedProfile = useCallback(() => api.getSavedMoodlePage("profiles", semester, courseNo, memberId!) as
    Promise<Pick<MoodlePageResult<MemberProfile>, "data" | "snapshotAt">>, [api, semester, courseNo, memberId]);
  const profilePage = useMoodlePage(readProfile, page === "profile", page === "profile", 1_800_000, false, savedProfile);
  const assignmentsPage = useMoodlePage(reads.assignments, ready, false, 300_000, false, saved.assignments);
  useWindowReturn(useCallback(() => {
    if (ready && page === "assignments" && assignmentsDueOnReturn()) void assignmentsPage.refresh("return");
  }, [ready, page, assignmentsPage.refresh]));
  const forumsPage = useMoodlePage(reads.forums, ready, overview || page === "forums", 300_000, false, saved.forums);
  const newsPage = useMoodlePage(reads.news, showsNews, showsNews, 300_000, false, saved.news);
  const newsCountPage = useMoodlePage(reads.newsCount, ready, overview, 300_000, false, saved.newsCount);
  const summaryPage = useMoodlePage(reads.summary, ready, overview, 300_000, false, saved.summary);
  const pendingView = useRef<Promise<void>>(Promise.resolve());
  const sentView = useRef(false);
  const forumId = forum?.id;
  const readDiscussions = useCallback(async () => {
    await pendingView.current;
    return forumId ? api.getForumDiscussions(forumId) : { data: [] };
  }, [api, forumId]);
  const savedDiscussions = useCallback(async (): Promise<Pick<MoodlePageResult<ForumDiscussion[]>, "data" | "snapshotAt">> => {
    await pendingView.current;
    return forumId ? await api.getSavedMoodlePage("discussions", forumId) as
      Pick<MoodlePageResult<ForumDiscussion[]>, "data" | "snapshotAt"> : {};
  }, [api, forumId]);
  const discussions = useMoodlePage(readDiscussions, page === "discussions", page === "discussions", 300_000, false,
    savedDiscussions);
  const readPosts = useCallback(() => {
    if (!discussion) return Promise.resolve({ data: [] });
    return api.getDiscussionPosts(discussion.id);
  }, [api, discussion]);
  const savedPosts = useCallback(async (): Promise<Pick<MoodlePageResult<ForumPost[]>, "data" | "snapshotAt">> =>
    discussion ? await api.getSavedMoodlePage("posts", discussion.id) as
      Pick<MoodlePageResult<ForumPost[]>, "data" | "snapshotAt"> : {}, [api, discussion]);
  // Mac reads a thread on every opening, as the list may not know of a reply yet.
  const posts = useMoodlePage(readPosts, page === "posts", page === "posts", 300_000, true, savedPosts);
  // Only a thread Moodle has answered for on this opening is viewed, not what is shown while it is asked.
  const viewedDiscussion = page === "posts" && !posts.error && !posts.awaitingRead && posts.data?.length
    ? discussion?.id : undefined;
  useEffect(() => {
    // Refreshes, including recovery after a failed refresh, are still the same opening.
    if (sentView.current || !viewedDiscussion) return;
    sentView.current = true;
    const view = forum ? api.markDiscussionViewed(viewedDiscussion, semester, courseNo, forum.id)
      : api.markDiscussionViewed(viewedDiscussion);
    pendingView.current = Promise.allSettled([pendingView.current, view]).then(() => {});
    // Like Mac's `MoodleDiscussionPages.markRead`, what the panel holds shows it read without a read.
    void view.then(() => {
      const rows = discussions.updateData(held => held.some(row => row.id === viewedDiscussion && row.unread)
        ? held.map(row => row.id === viewedDiscussion ? { ...row, unread: false } : row) : held);
      if (rows && !rows.some(row => row.unread)) forumsPage.updateData(held => held.some(row => row.id === forumId && row.unread)
        ? held.map(row => row.id === forumId ? { ...row, unread: false } : row) : held);
    }, () => {});
  }, [api, viewedDiscussion]);
  const assignments = assignmentsPage.data ?? cached;
  const sections = materialsPage.data?.sections ?? [];
  const [folderId, setFolderId] = useState<number>();
  const folder = sections.flatMap(section => section.materials).find(item => item.id === folderId);
  if (folderId !== undefined && !folder) setFolderId(undefined);
  const grades = gradesPage.data;
  const members = membersPage.data;
  const showsMembers = members?.some(person => !person.isMe);
  // Like Mac, the profile shows the list's own copy of the member.
  const shownMember = member && (members?.find(person => person.id === member.id) ?? member);
  const forums = forumsPage.data ?? [];
  const announcements = newsPage.data;
  const announcement = announcements?.find(item => item.id === articleId);
  const newsCount = newsCountPage.data;
  function openAnnouncement(item: CourseAnnouncement, rows: CourseAnnouncement[]) {
    setArticleId(item.id);
    setPage("article");
    const updated = rows.map(row => row.id === item.id ? { ...row, unread: 0 } : row);
    newsPage.updateData(() => updated);
    const snapshotAt = newsPage.snapshotAt;
    if (!snapshotAt) return;
    const edited = !newsPage.error && (!newsCountPage.snapshotAt || snapshotAt >= newsCountPage.snapshotAt)
      ? summaryAfterView(newsCount, announcementSummary(updated), item.unread) : undefined;
    // A second click can extend the same optimistic edit. Only the last
    // acknowledgement includes both views, whichever discussion it belongs to.
    const previous = announcementEdits.current;
    const batch = edited && (previous && previous.edited === newsCount ? previous : { edited, pending: 0 });
    if (batch) {
      batch.edited = edited;
      batch.pending++;
      announcementEdits.current = batch;
      newsCountPage.updateData(() => edited);
    }
    const view = api.markDiscussionViewed(item.id, semester, courseNo, snapshotAt, !newsPage.error);
    announcementView.current = Promise.allSettled([announcementView.current, view]).then(() => {});
    void view.then(saved => {
      if (batch && --batch.pending === 0 && saved) newsCountPage.reconcileData(batch.edited, saved);
    }, () => {
      if (batch) batch.pending--;
      return Promise.all([newsPage.refresh(), newsCountPage.refresh()]);
    });
  }
  const summary = summaryPage.data;
  const pages = { assignments: assignmentsPage, materials: materialsPage, members: membersPage, profile: profilePage,
    forums: forumsPage, grades: gradesPage, discussions, posts, announcements: newsPage, article: newsPage };
  const current = page && page !== "syllabus" ? pages[page] : undefined;
  const refreshError = current?.error;
  // A failed update is shown as Mac shows it, page by page. The assignment list, an announcement and a
  // member's profile say nothing about it, not even of an expired session.
  const refused = refreshError === "sign-in-failed";
  const reportsFailure = page !== "assignments" && page !== "article" && page !== "profile";
  // The discussion list already holds the post that opened a thread, so it shows without the replies.
  const openingPost = discussion && discussion !== clearedRow && [{ id: discussion.id, parentId: null, subject: discussion.title,
    author: discussion.author ?? "", body: discussion.preview, parts: discussion.parts, created: discussion.created,
    attachments: discussion.attachments }];
  const threadPosts = posts.data?.length ? posts.data : openingPost;
  const gradeCount = grades?.items.length ?? 0;
  const fileCount = sections.reduce((count, section) =>
    section.materials.reduce((total, item) => total + (item.folderFiles?.length ?? 1), count), 0);
  const [syllabus, setSyllabus] = useState<CourseSyllabus>();
  const filesEntry = useRef<HTMLButtonElement>(null);
  const gradesEntry = useRef<HTMLButtonElement>(null);
  const membersEntry = useRef<HTMLButtonElement>(null);
  const announcementsEntry = useRef<HTMLButtonElement>(null);
  const forumsEntry = useRef<HTMLButtonElement>(null);
  const assignmentsEntry = useRef<HTMLButtonElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const articleOrigin = useRef<HTMLButtonElement>(null);
  const selectedForumEntry = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    void window.tigerDuck.getCourseSyllabus(semester, courseNo).then(result => {
      if (active) setSyllabus(result);
    }).catch(() => {});
    return () => { active = false; };
  }, [courseNo, semester]);
  function openForum(selected: CourseForum) {
    setForumQuery("");
    setForum(selected);
    setPage("discussions");
  }
  function returnToDetails() {
    if (page === "materials" && folder) {
      setFolderId(undefined);
      requestAnimationFrame(() => document.getElementById(`course-folder-${folder.id}`)?.focus());
    } else if (page === "posts") {
      setPage("discussions");
      requestAnimationFrame(() => discussionOrigin.current?.focus());
    } else if (page === "profile") {
      setPage("members");
      requestAnimationFrame(() => memberOrigin.current?.focus());
    } else if (page === "article") {
      setPage("announcements");
      requestAnimationFrame(() => articleOrigin.current?.focus());
    } else if (page === "discussions" && forums.length > 1) {
      setPage("forums");
      requestAnimationFrame(() => selectedForumEntry.current?.focus());
    } else {
      const origins = { materials: filesEntry, assignments: assignmentsEntry, grades: gradesEntry, members: membersEntry,
        announcements: announcementsEntry, forums: forumsEntry, discussions: forumsEntry, syllabus: entry };
      const origin = page && origins[page];
      setPage(undefined);
      requestAnimationFrame(() => origin?.current?.focus());
    }
  }
  useEffect(() => { if (page) back.current?.focus({ preventScroll: page === "materials" }); }, [page]);
  // Mac opens a downloaded file only if its page is still on screen. A search and a folder stay on the
  // materials page, as Mac lists a folder's files there.
  useEffect(() => forgetPendingOpen, [page]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const title = page && { syllabus: messages.course_detail_syllabus, assignments: messages.course_detail_assignments_label,
    materials: folder?.name ?? messages.course_detail_files_label, announcements: messages.feature_announcements, article: announcement?.title,
    grades: `${messages.calendar_source_moodle} ${messages.course_detail_moodle_grades_label}`, members: messages.course_detail_members_label,
    profile: member?.name, forums: messages.course_detail_forums_label, discussions: forum?.name, posts: discussion?.title }[page];
  // A page with nothing to show, which is where Mac puts the progress or the failure. The assignment
  // list, an announcement and a member's profile always have something of their own.
  const missing = !!current && reportsFailure && current.data === undefined;
  // An expired session has a notice of its own, with the way to sign in again.
  const failed = refused || refreshError === "unreachable" || refreshError === "unavailable";
  const failedToLoad = missing && failed;
  const offline = refreshError === "unreachable";
  // Mac reads a page again on opening it only when what it holds is out of date, however its last update
  // went. The course reads some pages for its counts, so theirs can have failed before they are opened.
  // A sign-in this needs waits its turn for the stored password like any other.
  useEffect(() => {
    if (reportsFailure && current?.stale()) void current.refresh();
  }, [page]);
  function firstLoad() {
    if (!missing || !current) return null;
    // Under a thread's opening post Mac shows progress only while there are replies to wait for.
    const progress = page === "posts" && openingPost && !discussion?.replies ? null : <progress aria-label={title} />;
    if (!failedToLoad) return current.refreshing || !refreshError ? progress : null;
    const message = current.failure ? moodleFailureMessage(messages, current.failure)
      : offline ? messages.error_network_unavailable : messages.error_invalid_server_response;
    const Sign = offline ? WifiOff : TriangleAlert;
    return <MoodleFirstLoadFailure key={`failure-${page}`} message={message} refreshing={current.refreshing}
      progress={progress} icon={page !== "posts" && <Sign aria-hidden="true" />}
      retry={() => current.refresh()} returnFocus={back} />;
  }
  /** What Mac notes over saved content when updating it fails. */
  function updateNote() {
    if (offline) return { text: messages.error_network_unavailable, icon: <WifiOff size={16} aria-hidden="true" /> };
    const text = current?.failure?.kind === "site-maintenance"
      ? messages.error_moodle_site_maintenance : messages.course_moodle_refresh_failed;
    return { text, icon: <TriangleAlert size={16} aria-hidden="true" /> };
  }
  /** The notice for a request that failed for a reason other than the sign-in. */
  function requestFailure(error: AssignmentError | undefined) {
    if (error !== "unreachable" && error !== "unavailable") return null;
    return <p role="alert">{error === "unreachable" ? messages.error_network_unavailable : messages.error_invalid_server_response}</p>;
  }
  const expiredNotice = <p role="alert">
    {messages.error_session_expired}{" "}
    {/* The panel is modal and would take the first click on the sign-in screen, so it closes. Closing it
        also means no file opens over that screen. */}
    <button type="button" onClick={() => { onClose(); onLogin(); }}>{messages.action_sign_in_again}</button>
  </p>;
  return (
    <dialog ref={dialog} closedby="any" onClose={onClose} onKeyDown={event => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && page) {
        event.preventDefault();
        if (!event.repeat) returnToDetails();
        return;
      }
      const target = current ?? (overview && summaryDetails.current?.open ? summaryPage : undefined);
      if (!target || event.key.toLowerCase() !== "r" || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat) return;
      void target.refresh();
      if (page === "profile") void membersPage.refresh();
    }} onCancel={event => {
      if (page) { event.preventDefault(); returnToDetails(); }
    }}
      className="course-detail-panel" aria-labelledby="course-detail-title">
      {page ? <>
        <button type="button" ref={back} onClick={returnToDetails}>{messages.action_back}</button>
        <h2 id="course-detail-title">{title}</h2>
        {/* Over saved content Mac only notes the failure. The course itself keeps the way to sign in. */}
        {refreshError === "session-expired" && page !== "assignments" && current?.data === undefined && expiredNotice}
        {page !== "posts" && firstLoad()}
        {current && reportsFailure && <MoodleRefreshFailureNote key={`note-${page}`} returnFocus={back}
          failures={current.failures} note={current.data !== undefined && refreshError ? updateNote() : undefined} />}
        {page === "materials" && <CourseMaterials downloads={downloads} sections={sections} weeklyStart={materialsPage.data?.weeklyStart}
          semester={semester} courseNo={courseNo} folder={folder} openFolder={id => { setFolderId(id); back.current?.focus(); }} />}
        {page === "grades" && grades && <MoodleGrades report={grades} />}
        {(page === "members" || page === "profile") && members && <div hidden={page !== "members"}><MoodleMemberList members={members} selectedId={member?.id} origin={memberOrigin}
          onSelect={person => { setMember(person); setPage("profile"); }} /></div>}
        {page === "profile" && shownMember && <MemberProfileView key={shownMember.id} member={shownMember} profile={profilePage.data}
          openPicture={() => api.openMemberPicture(semester, courseNo, shownMember.id)} />}
        {page === "syllabus" && syllabus && <CourseSyllabusView syllabus={syllabus} />}
        {page === "assignments" && <MoodleAssignmentList items={assignments} />}
        {page === "announcements" && <div className="course-assignments">
          {announcements?.map(item => <button key={item.id} type="button"
            ref={item.id === announcement?.id ? articleOrigin : undefined}
            onClick={() => openAnnouncement(item, announcements)}>
            <Megaphone size={18} aria-hidden="true" />
            <span>{item.title}{item.author && <small>{item.author}</small>}</span>
            {item.unread > 0 && <span className="course-unread" role="img" aria-label={messages.bulletin_unread_dot_label} />}
          </button>)}
        </div>}
        {page === "article" && announcement && <article className="course-announcement">
          {announcement.author && <p>{announcement.author}</p>}
          {announcement.created !== null && <time>{new Date(announcement.created).toLocaleString(locale)}</time>}
          <p>{announcement.parts
            ? <LinkedText parts={announcement.parts} /> : announcement.body}</p>
          {!!announcement.attachments?.length && <ul className="course-material-list">
            {announcement.attachments.map(file => <AttachmentRow key={file.url} file={file} discussionId={announcement.id}
              downloads={downloads} semester={semester} courseNo={courseNo} source="news" />)}
          </ul>}
        </article>}
        {page === "forums" && <div className="course-assignments">{forums.map(item =>
          <button type="button" key={item.id} ref={item.id === forum?.id ? selectedForumEntry : undefined}
            onClick={() => openForum(item)}>
            <span>{item.name}{item.intro && <small>{item.intro}</small>}</span>
            <span>{item.count}</span>{item.unread && <small>{messages.bulletin_unread_dot_label}</small>}
          </button>)}</div>}
        {page === "discussions" && !failedToLoad && <ForumDiscussions rows={discussions.data}
          query={forumQuery} setQuery={setForumQuery}
          failed={refreshError === "session-expired" && discussions.data === undefined} retry={discussions.refresh}
          selected={discussion?.id} origin={discussionOrigin} open={row => {
            sentView.current = false;
            setDiscussion(row);
            setPage("posts");
          }} />}
        {page === "posts" && forum && discussion && <>
          {threadPosts && <DiscussionPosts posts={threadPosts} downloads={downloads} semester={semester}
            courseNo={courseNo} source={{ forumId: forum.id, discussionId: discussion.id }} />}
          {firstLoad()}
        </>}
      </> : <>
        <header className="course-detail-heading">
          <h2 id="course-detail-title">{name}</h2>
          {syllabus && <button type="button" ref={entry} onClick={() => setPage("syllabus")}
            aria-label={messages.course_detail_syllabus} title={messages.course_detail_syllabus}>
            <FileText aria-hidden="true" />
          </button>}
          {showsMoodle && available && <button type="button"
            aria-label={messages.a11y_course_detail_open_moodle} title={messages.a11y_course_detail_open_moodle}
            onClick={() => void window.tigerDuck.openMoodleCourse(semester, courseNo).catch(() => {})}>
            <ExternalLink aria-hidden="true" />
          </button>}
        </header>
        <hr style={{ backgroundColor: color }} />
        {children}
        {showsMoodle && (expired || [...Object.values(pages), newsCountPage, summaryPage].some(value => value.error === "session-expired")) && expiredNotice}
        {showsMoodle && (newsCount || fileCount > 0 || assignments.length > 0 || gradeCount > 0 || showsMembers || forums.length > 0 || summary) &&
          <section className="course-assignments" aria-labelledby="course-moodle-title">
            <h3 id="course-moodle-title">{messages.calendar_source_moodle}</h3>
            {newsCount && <button type="button" ref={announcementsEntry} onClick={() => setPage("announcements")}>
              <Megaphone size={18} aria-hidden="true" />
              <span>{messages.feature_announcements} {newsCount.unread > 0 &&
                <span className="course-unread" role="img" aria-label={messages.bulletin_unread_dot_label} />}</span>
              <span>{newsCount.count}</span>
            </button>}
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
            {gradeCount > 0 && <button type="button" ref={gradesEntry} onClick={() => setPage("grades")}>
              <GraduationCap size={18} aria-hidden="true" />
              <span>{messages.course_detail_moodle_grades_label}</span>
              <span>{gradeCount}</span>
            </button>}
            {members && showsMembers && <button type="button" ref={membersEntry} onClick={() => setPage("members")}>
              <Users size={18} aria-hidden="true" />
              <span>{messages.course_detail_members_label}</span>
              <span>{members.length}</span>
            </button>}
            {forums.length > 0 && <button type="button" className="forum-entry" ref={forumsEntry}
              onClick={() => forums.length === 1 ? openForum(forums[0]) : setPage("forums")}>
              <MessagesSquare size={18} aria-hidden="true" />
              <span>{messages.course_detail_forums_label}</span>
              <span>{forums.reduce((total, item) => total + item.count, 0)}</span>
              {forums.some(item => item.unread) && <small>{messages.bulletin_unread_dot_label}</small>}
            </button>}
            {summary && <details className="moodle-course-summary" ref={summaryDetails}>
              <summary>
                <strong>{messages.course_detail_summary_label}</strong>
                <span>{summary}</span>
              </summary>
              {requestFailure(summaryPage.error)}
              <div>{summary.split(/\n+/).filter(Boolean).map((line, index) => <p key={index}>{line}</p>)}</div>
            </details>}
          </section>}
      </>}
    </dialog>
  );
}
