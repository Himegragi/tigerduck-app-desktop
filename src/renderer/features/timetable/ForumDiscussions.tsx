import type { RefObject } from "react";
import type { ForumDiscussion, ForumPost } from "../../../shared/course-forums";
import { useLocalization } from "../../localization";

export function ForumDiscussions({ rows, failed, retry, open, selected, origin }: {
  open: (row: ForumDiscussion) => void; selected?: number; origin: RefObject<HTMLButtonElement | null>;
  rows?: ForumDiscussion[]; failed: boolean; retry: () => void;
}) {
  const { messages } = useLocalization();
  return <>
    {failed && <div>
      <button type="button" onClick={retry}>{messages.action_retry}</button>
    </div>}
    {!failed && !rows && <p role="status">{messages.desktop_class_table_loading_value}</p>}
    <ul className="forum-discussions">{rows?.map(row =>
    <li key={row.id}>
      <button type="button" onClick={() => open(row)} ref={selected === row.id ? origin : undefined}>
        <strong>{row.title}</strong>
        {row.unread && <small>{messages.bulletin_unread_dot_label}</small>}
        {row.pinned && <small>{messages.course_forum_pinned}</small>}
        {row.preview && <span className="forum-preview">{row.preview}</span>}
        {row.replies > 0 && <small>{messages.school_mail_reply} {row.replies}</small>}
      </button>
    </li>)}</ul>
  </>;
}

export function DiscussionPosts({ posts }: { posts: ForumPost[] }) {
  const ids = new Set(posts.map(post => post.id));
  const replies = new Map<number | null, ForumPost[]>();
  for (const post of posts) {
    const parent = post.parentId !== null && ids.has(post.parentId) ? post.parentId : null;
    const siblings = replies.get(parent);
    if (siblings) siblings.push(post);
    else replies.set(parent, [post]);
  }
  function list(parent: number | null): React.ReactNode {
    const children = replies.get(parent);
    // Consume each group once, including when Moodle returns a duplicate ID.
    replies.delete(parent);
    return children && <ul>{children.map(post => <li key={post.id}>
      <strong>{post.subject}</strong>
      {post.author && <small>{post.author}</small>}
      <p>{post.body}</p>
      {list(post.id)}
    </li>)}</ul>;
  }
  return <div className="discussion-posts">{list(null)}</div>;
}
