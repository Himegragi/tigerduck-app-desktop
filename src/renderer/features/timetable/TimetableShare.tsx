import { Check, Link, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import type { SharedTimetable } from "../../../shared/timetable-share";
import type { Timetable } from "../../../shared/timetable";
import { useMessages } from "../../localization";
import { timetableShareLink } from "./timetable-share-link";

// Maximum alphanumeric characters in a version 40 QR symbol at correction level M.
const maxQrLength = 3391;

export function TimetableShare({ studentId, timetable }: { studentId: string; timetable: Timetable }) {
  const messages = useMessages();
  const [available, setAvailable] = useState<SharedTimetable["terms"]>();
  const [selection, setSelection] = useState(timetable.semester);
  const [sharedAt, setSharedAt] = useState<Date>();
  const [copies, setCopies] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    setAvailable(undefined);
    void window.tigerDuck.timetableShareTerms().then(terms => {
      if (active) setAvailable(terms);
    }).catch(() => {});
    return () => { active = false; };
  }, [studentId, timetable, sharedAt]);
  const shown = { semester: timetable.semester, courseNos: timetable.courses.map(course => course.courseNo) };
  const terms = [shown, ...(available ?? []).filter(term => term.semester !== shown.semester)]
    .filter(term => term.courseNos.length && /^\d{3}[0-9A-Z]$/i.test(term.semester))
    .sort((a, b) => b.semester.localeCompare(a.semester));
  const selected = selection === "all" ? terms : terms.filter(term => term.semester === selection);
  const link = sharedAt && (selection !== "all" || available) ? timetableShareLink(studentId, selected, sharedAt) : undefined;
  useEffect(() => {
    if (sharedAt) dialog.current?.showModal();
  }, [sharedAt]);
  useEffect(() => {
    if (!copies) return;
    const timer = setTimeout(() => setCopies(0), 1500);
    return () => clearTimeout(timer);
  }, [copies]);
  return <>
    <button type="button" className="timetable-share-button" disabled={!terms.some(term => timetableShareLink(studentId, [term], new Date()))} onClick={() => {
      setSelection(shown.courseNos.length ? shown.semester : terms[0].semester);
      setSharedAt(new Date());
    }}>
      <QrCode size={16} aria-hidden="true" /> {messages.class_table_share}
    </button>
    {sharedAt && <dialog ref={dialog} className="timetable-share-dialog" aria-labelledby="timetable-share-title"
      onClose={() => { setCopies(0); setSharedAt(undefined); }}>
      <h2 id="timetable-share-title">{messages.class_table_share}</h2>
      {link && link.length <= maxQrLength ? <QRCodeSVG className="timetable-share-qr" value={link} size={260} level="M" boostLevel={false}
        marginSize={4} role="img" aria-label={messages.a11y_class_table_share_qr} /> : <p>{messages.library_qr_generate_failed}</p>}
      <p>{studentId.toUpperCase()} · {selection === "all" ? messages.class_table_share_all_semesters : selection}</p>
      <label>{messages.class_table_semester_picker_label} <select value={selection} onChange={event => {
        setSelection(event.target.value);
        setCopies(0);
      }}>
        <option value="all" disabled={!available}>{messages.class_table_share_all_semesters}</option>
        {terms.map(term => <option key={term.semester}>{term.semester}</option>)}
      </select></label>
      <footer>
        <span role="status">{copies > 0 && messages.class_table_share_link_copied}</span>
        <button type="button" aria-label={messages.class_table_share_copy_link} title={messages.class_table_share_copy_link}
          disabled={!link} onClick={async () => {
            if (!link) return;
            await window.tigerDuck.copyTimetableShareLink(new URL(link).href);
            setCopies(n => n + 1);
          }}>
          {copies ? <Check size={16} /> : <Link size={16} />}
        </button>
        <form method="dialog"><button autoFocus>{messages.action_done}</button></form>
      </footer>
    </dialog>}
  </>;
}
