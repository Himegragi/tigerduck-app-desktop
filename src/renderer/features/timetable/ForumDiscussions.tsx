import type { ForumDiscussion } from "../../../shared/course-forums";
import { useLocalization } from "../../localization";

export function ForumDiscussions({ rows, failed, retry }: {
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
      <strong>{row.title}</strong>
      {row.unread && <small>{messages.bulletin_unread_dot_label}</small>}
      {row.pinned && <small>{messages.course_forum_pinned}</small>}
      {row.preview && <p>{row.preview}</p>}
      {row.replies > 0 && <small>{messages.school_mail_reply} {row.replies}</small>}
    </li>)}</ul>
  </>;
}
