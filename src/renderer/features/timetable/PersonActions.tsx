import { CircleEllipsis } from "lucide-react";
import { useRef, useState } from "react";
import { ContextMenu, type ContextMenuPosition } from "../../components/ContextMenu";
import { formatMessage, useMessages } from "../../localization";

interface Props {
  openPicker: () => void;
  busy: boolean;
  nickname: string;
  onDelete: () => Promise<void>;
  onRename: (draft: string) => Promise<void>;
  /** A pen pal may be renamed (Mac) but never deleted locally; pairing ends on the backend (#217). */
  canDelete?: boolean;
  /**
   * For a pen pal, the name with no nickname set (Mac `nicknamePlaceholder`): the rename
   * field starts empty at that name, and saving an empty field restores it.
   */
  defaultNickname?: string;
}

export function PersonActions({ openPicker, busy, nickname, onRename, onDelete, canDelete = true, defaultNickname }: Props) {
  const messages = useMessages();
  const [menu, setMenu] = useState<ContextMenuPosition>();
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return <>
    <button type="button" disabled={busy} aria-label={messages.class_table_more_actions}
      title={messages.class_table_more_actions} aria-haspopup="menu" aria-expanded={!!menu}
      onClick={event => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        setMenu({ x: left, y: bottom });
      }}><CircleEllipsis size={16} aria-hidden="true" /></button>
    {menu && <ContextMenu label={messages.class_table_more_actions} position={menu}
      entries={[
        { label: messages.class_table_import, onSelect: openPicker },
        "separator" as const,
        { label: messages.class_table_rename_title, onSelect: () => {
          setDraft(defaultNickname !== undefined && nickname === defaultNickname ? "" : nickname);
          setFailed(false);
          dialog.current?.showModal();
        } },
        ...(canDelete ? [{ label: messages.class_table_delete_user, onSelect: () => {
          setFailed(false);
          deleteDialog.current?.showModal();
        } }] : []),
      ]} onClose={() => setMenu(undefined)} />}
    <dialog ref={deleteDialog} role="alertdialog" className="confirm-alert" aria-labelledby="delete-person-title"
      onCancel={event => { if (saving) event.preventDefault(); }}>
      <h2 id="delete-person-title">{formatMessage(messages.class_table_delete_user_confirm, nickname)}</h2>
      {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
      <div className="confirm-alert-actions">
        <button type="button" autoFocus disabled={saving} onClick={() => deleteDialog.current?.close()}>{messages.action_cancel}</button>
        <button type="button" className="destructive" disabled={saving} onClick={() => void submit(onDelete)}>{messages.class_table_delete}</button>
      </div>
    </dialog>
    <dialog ref={dialog} className="timetable-import" aria-labelledby="rename-person-title"
      onCancel={event => { if (saving) event.preventDefault(); }}>
      <h2 id="rename-person-title">{messages.class_table_rename_title}</h2>
      <form onSubmit={event => {
        event.preventDefault();
        if (draft.trim() || defaultNickname) void submit(async () => {
          await onRename(draft);
          dialog.current?.close();
        });
      }}>
        <label>{messages.class_table_nickname}
          <input disabled={saving} value={draft} placeholder={defaultNickname} onChange={event => setDraft(event.target.value)} />
        </label>
        {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>{messages.action_cancel}</button>
          <button type="submit" disabled={saving || (!draft.trim() && !defaultNickname)}>{messages.action_save}</button>
        </footer>
      </form>
    </dialog>
  </>;
}
