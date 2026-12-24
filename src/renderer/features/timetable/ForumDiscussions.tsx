import { useState } from "react";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import type { RefObject } from "react";
import type { ForumDiscussion, ForumFileSource, ForumPost } from "../../../shared/course-forums";
import type { CourseDownloadProgress } from "../../../shared/course-materials";
import { CourseFileButton } from "./CourseFileButton";
import { useLocalization } from "../../localization";

export function ForumDiscussions({ rows, failed, retry, open, selected, origin }: {
  open: (row: ForumDiscussion) => void; selected?: number; origin: RefObject<HTMLButtonElement | null>;
  rows?: ForumDiscussion[]; failed: boolean; retry: () => void;
}) {
  const { messages } = useLocalization();
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLocaleLowerCase();
  const matches = rows?.filter(row => row.title.toLocaleLowerCase().includes(keyword) ||
    row.preview.toLocaleLowerCase().includes(keyword) || row.author?.toLocaleLowerCase().includes(keyword));
  const [menu, setMenu] = useState<{
    row: ForumDiscussion; position: ContextMenuPosition; container?: HTMLDialogElement;
  }>();
  return <>
    <p>{messages.desktop_forum_reply_hint.replace("%1$s", messages.desktop_action_open_in_moodle)}</p>
    {failed && <div>
      <button type="button" onClick={retry}>{messages.action_retry}</button>
    </div>}
    {rows && <input type="search" aria-label={messages.action_search} placeholder={messages.action_search}
      value={query} onChange={event => setQuery(event.target.value)} />}
    {keyword && matches?.length === 0 && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
    <ul className="forum-discussions">{matches?.map(row =>
    <li key={row.id}>
      <button type="button" onClick={() => open(row)} ref={selected === row.id ? origin : undefined} aria-haspopup="menu" onContextMenu={event => {
        event.preventDefault();
        event.currentTarget.focus();
        setMenu({ row, position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined });
      }}>
        <strong>{row.title}</strong>
        {row.unread && <small>{messages.bulletin_unread_dot_label}</small>}
        {row.pinned && <small>{messages.course_forum_pinned}</small>}
        {row.preview && <span className="forum-preview">{row.preview}</span>}
        {row.replies > 0 && <small>{messages.school_mail_reply} {row.replies}</small>}
      </button>
    </li>)}</ul>
    {menu && <ContextMenu label={menu.row.title} position={menu.position} container={menu.container}
      entries={[{ label: messages.desktop_action_open_in_moodle,
        onSelect: () => void window.tigerDuck.openForumDiscussion(menu.row.id).catch(() => {}) }]}
      onClose={() => setMenu(undefined)} />}
  </>;
}

/** As Mac dates a post: in Taipei, with the year only when it is not this one. */
const taipei = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function postDate(created: number) {
  const parts = (time: number) => Object.fromEntries(taipei.formatToParts(time).map(part => [part.type, part.value]));
  const { year, month, day, hour, minute } = parts(created);
  return `${year === parts(Date.now()).year ? "" : year + "/"}${month}/${day} ${hour}:${minute}`;
}

export function DiscussionPosts({ posts, downloads, semester, courseNo, source }: {
  posts: ForumPost[]; downloads: CourseDownloadProgress[]; semester: string; courseNo: string; source: ForumFileSource;
}) {
  const ids = new Set(posts.map(post => post.id));
  const replies = new Map<number | null, ForumPost[]>();
  for (const post of posts) {
    const parent = post.parentId !== null && ids.has(post.parentId) ? post.parentId : null;
    const siblings = replies.get(parent);
    if (siblings) siblings.push(post);
    else replies.set(parent, [post]);
  }
  // Like Mac (MoodleDiscussionView.swift:204), only the post that opened the thread shows its subject.
  const opening = replies.get(null)?.[0];
  function list(parent: number | null): React.ReactNode {
    const children = replies.get(parent);
    // Consume each group once, including when Moodle returns a duplicate ID.
    replies.delete(parent);
    return children && <ul>{children.map(post => <li key={post.id}>
      {post === opening && <strong>{post.subject}</strong>}
      {post.author && <small>{post.author}</small>}
      {!!post.created && <small><time dateTime={new Date(post.created).toISOString()}>{postDate(post.created)}</time></small>}
      <p>{post.parts?.map((part, index) => part.url
        ? <a key={index} href={part.url} onClick={event => {
          event.preventDefault();
          // Like Mac, following a link means a file still downloading is no longer the one waited for.
          void window.tigerDuck.leaveCourseFilePage().catch(() => {});
          void window.tigerDuck.openBulletinLink(event.currentTarget.href).catch(() => {});
        }}>{part.text}</a> : part.text) ?? post.body}</p>
      {!!post.attachments?.length && <div className="course-material-list">
        {post.attachments.map(file => <div key={file.url}><CourseFileButton downloads={downloads} semester={semester}
          courseNo={courseNo} source={source} url={file.url} label={file.name} /></div>)}
      </div>}
      {list(post.id)}
    </li>)}</ul>;
  }
  return <div className="discussion-posts">{list(null)}</div>;
}
