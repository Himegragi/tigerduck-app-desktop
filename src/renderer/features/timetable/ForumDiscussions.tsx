import { useState } from "react";
import { MessageSquare, Paperclip, Pin, Search } from "lucide-react";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import type { RefObject } from "react";
import type { ForumDiscussion, ForumFileSource, ForumPost } from "../../../shared/course-forums";
import type { CourseDownloadProgress } from "../../../shared/course-materials";
import { AttachmentRow } from "./MoodleRow";
import { LinkedText } from "./LinkedText";
import { useLocalization } from "../../localization";

function activity(row: ForumDiscussion) {
  return row.modified ?? row.created ?? 0;
}

export function ForumDiscussions({ rows, failed, retry, open, selected, origin, query, setQuery }: {
  query: string; setQuery: (query: string) => void;
  open: (row: ForumDiscussion) => void; selected?: number; origin: RefObject<HTMLButtonElement | null>;
  rows?: ForumDiscussion[]; failed: boolean; retry: () => void;
}) {
  const { messages, locale } = useLocalization();
  const fold = (text: string) => text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
  const keyword = fold(query.trim());
  const matches = rows?.filter(row => !keyword || [row.title, row.preview, row.author]
    .some(value => value && fold(value).includes(keyword)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || activity(b) - activity(a) || b.id - a.id);
  const [menu, setMenu] = useState<{
    row: ForumDiscussion; position: ContextMenuPosition; container?: HTMLDialogElement;
  }>();
  return <>
    <p className="forum-hint">{messages.desktop_forum_reply_hint.replace("%1$s", messages.desktop_action_open_in_moodle)}</p>
    {failed && <div>
      <button type="button" onClick={retry}>{messages.action_retry}</button>
    </div>}
    {rows && <label className="forum-search">
      <Search size={16} aria-hidden="true" />
      <input type="search" aria-label={messages.action_search} placeholder={messages.action_search}
        value={query} onChange={event => setQuery(event.target.value)} />
    </label>}
    {keyword && matches?.length === 0 && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
    <ul className="forum-discussions">{matches?.map(row =>
    <li key={row.id}>
      <button type="button" onClick={() => open(row)} ref={selected === row.id ? origin : undefined} aria-haspopup="menu" onContextMenu={event => {
        event.preventDefault();
        event.currentTarget.focus();
        setMenu({ row, position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined });
      }}>
        <DiscussionCard row={row} />
      </button>
    </li>)}</ul>
    {menu && <ContextMenu label={menu.row.title} position={menu.position} container={menu.container}
      entries={[{ label: messages.desktop_action_open_in_moodle,
        onSelect: () => void window.tigerDuck.openForumDiscussion(menu.row.id).catch(() => {}) }]}
      onClose={() => setMenu(undefined)} />}
  </>;
}

function DiscussionCard({ row }: { row: ForumDiscussion }) {
  const { messages, locale } = useLocalization();
  const date = new Date(activity(row));
  const attached = !!row.attachments?.length;
  return <>
    <span className="forum-heading">
      {row.unread && <span className="course-unread"><span className="visually-hidden">{messages.bulletin_unread_dot_label}</span></span>}
      {row.pinned && <>
        <Pin className="forum-pin" size={14} fill="currentColor" aria-hidden="true" />
        <span className="visually-hidden">{messages.course_forum_pinned}</span>
      </>}
      <span className="forum-title">{row.title}</span>
      {attached && <Paperclip size={14} aria-hidden="true" />}
      {!!date.getTime() && <time dateTime={date.toISOString()}>{listDate(date.getTime())}</time>}
    </span>
    {row.preview && <span className="forum-preview">{row.preview}</span>}
    {attached && <span className="visually-hidden">{messages.school_mail_attachments}</span>}
    {(row.author || row.replies > 0) && <small className="forum-footer">
      {row.author && <>
        <span className="forum-avatar" aria-hidden="true">{Array.from(row.author)[0]}</span>
        <span className="forum-author">{row.author}</span>
      </>}
      {row.replies > 0 && <span className="forum-replies">
        <MessageSquare size={14} aria-hidden="true" />
        <span className="visually-hidden">{messages.school_mail_reply}</span> {row.replies.toLocaleString(locale)}
      </span>}
    </small>}
  </>;
}

/** As Mac dates a post: in Taipei, with the year only when it is not this one. */
const taipei = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const parts = (time: number) => Object.fromEntries(taipei.formatToParts(time).map(part => [part.type, part.value]));
function listDate(modified: number) {
  const { year, month, day, hour, minute } = parts(modified);
  const today = parts(Date.now());
  if (year !== today.year) return `${year}/${month}/${day}`;
  return month === today.month && day === today.day ? `${hour}:${minute}` : `${Number(month)}/${Number(day)}`;
}
function postDate(created: number) {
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
      <p>{post.parts ? <LinkedText parts={post.parts} /> : post.body}</p>
      {!!post.attachments?.length && <div className="course-material-list">
        {post.attachments.map(file => <AttachmentRow key={file.url} as="div" file={file} discussionId={source.discussionId}
          downloads={downloads} semester={semester} courseNo={courseNo} source={source} />)}
      </div>}
      {list(post.id)}
    </li>)}</ul>;
  }
  return <div className="discussion-posts">{list(null)}</div>;
}
