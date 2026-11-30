import { useState } from "react";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import type { ForumDiscussion } from "../../../shared/course-forums";
import { useLocalization } from "../../localization";

export function ForumDiscussions({ rows, failed, retry }: {
  rows?: ForumDiscussion[]; failed: boolean; retry: () => void;
}) {
  const { messages } = useLocalization();
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLocaleLowerCase();
  const matches = rows?.filter(row => row.title.toLocaleLowerCase().includes(keyword) ||
    row.preview.toLocaleLowerCase().includes(keyword));
  const [menu, setMenu] = useState<{
    row: ForumDiscussion; position: ContextMenuPosition; container?: HTMLDialogElement;
  }>();
  return <>
    <p>{messages.desktop_forum_reply_hint.replace("%1$s", messages.desktop_action_open_in_moodle)}</p>
    {failed && <div>
      <button type="button" onClick={retry}>{messages.action_retry}</button>
    </div>}
    {!failed && !rows && <p role="status">{messages.desktop_class_table_loading_value}</p>}
    {rows && <input type="search" aria-label={messages.action_search} placeholder={messages.action_search}
      value={query} onChange={event => setQuery(event.target.value)} />}
    <ul className="forum-discussions">{matches?.map(row =>
    <li key={row.id} tabIndex={0} aria-haspopup="menu" onContextMenu={event => {
      event.preventDefault();
      event.currentTarget.focus();
      setMenu({ row, position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined });
    }}>
      <strong>{row.title}</strong>
      {row.unread && <small>{messages.bulletin_unread_dot_label}</small>}
      {row.pinned && <small>{messages.course_forum_pinned}</small>}
      {row.preview && <p>{row.preview}</p>}
      {row.replies > 0 && <small>{messages.school_mail_reply} {row.replies}</small>}
    </li>)}</ul>
    {menu && <ContextMenu label={menu.row.title} position={menu.position} container={menu.container}
      entries={[{ label: messages.desktop_action_open_in_moodle,
        onSelect: () => void window.tigerDuck.openForumDiscussion(menu.row.id).catch(() => {}) }]}
      onClose={() => setMenu(undefined)} />}
  </>;
}
