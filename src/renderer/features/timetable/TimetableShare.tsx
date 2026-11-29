import { Check, Link, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import type { Timetable } from "../../../shared/timetable";
import { useMessages } from "../../localization";
import { timetableShareLink } from "./timetable-share-link";

export function TimetableShare({ studentId, timetable }: { studentId: string; timetable: Timetable }) {
  const messages = useMessages();
  const [link, setLink] = useState<string>();
  const [copies, setCopies] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const currentLink = () => timetableShareLink(studentId, timetable.semester, timetable.courses.map((course) => course.courseNo), new Date());
  useEffect(() => {
    if (link) dialog.current?.showModal();
  }, [link]);
  useEffect(() => {
    if (!copies) return;
    const timer = setTimeout(() => setCopies(0), 1500);
    return () => clearTimeout(timer);
  }, [copies]);
  return <>
    <button type="button" className="timetable-share-button" disabled={!currentLink()} onClick={() => setLink(currentLink())}>
      <QrCode size={16} aria-hidden="true" /> {messages.class_table_share}
    </button>
    {link && <dialog ref={dialog} className="timetable-share-dialog" aria-labelledby="timetable-share-title"
      onClose={() => { setCopies(0); setLink(undefined); }}>
      <h2 id="timetable-share-title">{messages.class_table_share}</h2>
      <QRCodeSVG className="timetable-share-qr" value={link} size={260} level="M" boostLevel={false}
        marginSize={4} role="img" aria-label={messages.a11y_class_table_share_qr} />
      <p>{studentId.toUpperCase()} · {timetable.semester}</p>
      <footer>
        <span role="status">{copies > 0 && messages.class_table_share_link_copied}</span>
        <button type="button" aria-label={messages.class_table_share_copy_link} title={messages.class_table_share_copy_link}
          onClick={async () => { await window.tigerDuck.copyTimetableShareLink(new URL(link).href); setCopies((n) => n + 1); }}>
          {copies ? <Check size={16} /> : <Link size={16} />}
        </button>
        <form method="dialog"><button autoFocus>{messages.action_done}</button></form>
      </footer>
    </dialog>}
  </>;
}
