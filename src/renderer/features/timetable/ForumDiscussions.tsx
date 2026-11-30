import { useEffect, useState } from "react";
import type { ForumDiscussion } from "../../../shared/course-forums";
import { useLocalization } from "../../localization";

export function ForumDiscussions({ forumId, refresh }: { forumId: number; refresh: number }) {
  const { messages } = useLocalization();
  const [rows, setRows] = useState<ForumDiscussion[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void window.tigerDuck.getForumDiscussions(forumId).then(items => {
      if (active) { setRows(items); setFailed(false); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [forumId, refresh, attempt]);
  return <>
    {failed && <div role="alert">{messages.error_invalid_server_response}
      <button type="button" onClick={() => setAttempt(value => value + 1)}>{messages.action_retry}</button>
    </div>}
    {!failed && !rows && <p role="status">{messages.desktop_class_table_loading_value}</p>}
    <ul className="forum-discussions">{rows?.map(row =>
    <li key={row.id}>
      <strong>{row.title}</strong>
      {row.unread && <small>{messages.bulletin_unread_dot_label}</small>}
      {row.pinned && <small>{messages.course_forum_pinned}</small>}
      {row.preview && <p>{row.preview}</p>}
      {row.replies > 0 && <small>{messages.school_mail_reply} {row.replies}</small>}
    </li>)}</ul>
  </>;
}
