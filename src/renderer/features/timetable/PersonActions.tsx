import { CircleEllipsis } from "lucide-react";
import { useRef, useState } from "react";
import { ContextMenu, type ContextMenuPosition } from "../../components/ContextMenu";
import { useMessages } from "../../localization";

interface Props {
  openPicker: () => void;
  busy: boolean;
  nickname: string;
  onRename: (draft: string) => Promise<void>;
}

export function PersonActions({ openPicker, busy, nickname, onRename }: Props) {
  const messages = useMessages();
  const [menu, setMenu] = useState<ContextMenuPosition>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    if (saving || !draft.trim()) return;
    setSaving(true);
    setFailed(false);
    try {
      await onRename(draft);
      dialog.current?.close();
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
        "separator",
        { label: messages.class_table_rename_title, onSelect: () => {
          setDraft(nickname);
          setFailed(false);
          dialog.current?.showModal();
        } },
      ]} onClose={() => setMenu(undefined)} />}
    <dialog ref={dialog} className="timetable-import" aria-labelledby="rename-person-title"
      onCancel={event => { if (saving) event.preventDefault(); }}>
      <h2 id="rename-person-title">{messages.class_table_rename_title}</h2>
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>{messages.class_table_nickname}
          <input disabled={saving} value={draft} onChange={event => setDraft(event.target.value)} />
        </label>
        {failed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
        <footer>
          <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>{messages.action_cancel}</button>
          <button type="submit" disabled={saving || !draft.trim()}>{messages.action_save}</button>
        </footer>
      </form>
    </dialog>
  </>;
}
