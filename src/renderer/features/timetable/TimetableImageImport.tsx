import { ScanQrCode } from "lucide-react";
import jsQR from "jsqr";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { decodeTimetableShare, ShareCodeError, type SharedTimetable } from "../../../shared/timetable-share";
import type { ImportedTimetable } from "../../../shared/timetable";
import { formatMessage, useLocalization } from "../../localization";

async function readImage(file: File) {
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  // Keep phone screenshots legible without scanning a full-resolution camera photo.
  const scale = Math.min(1, 2400 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  try { context.drawImage(image, 0, 0, canvas.width, canvas.height); }
  finally { image.close(); }
  let failure = new ShareCodeError("unrelated");
  let pairing = false;
  const scanned = new Set<string>();
  while (true) {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const qr = jsQR(pixels.data, pixels.width, pixels.height);
    if (!qr) break;
    try { return { ...decodeTimetableShare(qr.data), code: qr.data }; } catch (error) {
      if (error instanceof ShareCodeError && error.reason === "pairing") pairing = true;
      else if (error instanceof ShareCodeError && (error.reason === "newer" || failure.reason === "unrelated")) failure = error;
    }
    const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = qr.location;
    const location = JSON.stringify(topLeftCorner);
    if (scanned.has(location)) break;
    scanned.add(location);
    context.beginPath();
    context.moveTo(topLeftCorner.x, topLeftCorner.y);
    for (const point of [topRightCorner, bottomRightCorner, bottomLeftCorner]) context.lineTo(point.x, point.y);
    context.fillStyle = "white";
    context.fill();
  }
  if (pairing) throw new ShareCodeError("pairing");
  throw failure;
}

export function TimetableImageImport({ studentId, onImport, shareCode, picker, children }: {
  picker: RefObject<HTMLInputElement | null>;
  studentId: string;
  shareCode?: string;
  onImport: (person: ImportedTimetable) => void;
  children?: (openPicker: () => void, busy: boolean) => ReactNode;
}) {
  const { messages, locale } = useLocalization();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SharedTimetable & { code: string; existing?: ImportedTimetable }>();
  const [problem, setProblem] = useState<"lookup" | "own" | "unrelated" | "damaged" | "newer" | "pairing">();
  const [failed, setFailed] = useState(false);
  const [nickname, setNickname] = useState("");
  useEffect(() => {
    if (problem || preview) dialog.current?.showModal();
  }, [problem, preview]);

  useEffect(() => {
    if (shareCode) void select(shareCode);
  }, [shareCode]);

  async function select(source: File | string) {
    setPreview(undefined);
    setProblem(undefined);
    setFailed(false);
    setBusy(true);
    try {
      const table = typeof source === "string" ? { ...decodeTimetableShare(source), code: source } : await readImage(source);
      if (table.studentId === studentId.toUpperCase()) setProblem("own");
      else {
        const people = await window.tigerDuck.getImportedTimetables().catch(() => undefined);
        if (!people) {
          setProblem("lookup");
          return;
        }
        const existing = table.studentId ? people.find(person => person.studentId === table.studentId) : undefined;
        setNickname(existing?.nickname ?? table.studentId);
        setPreview({ ...table, existing });
      }
    } catch (error) {
      setProblem(error instanceof ShareCodeError ? error.reason : "unrelated");
    } finally { setBusy(false); }
  }
  async function confirm() {
    if (!preview || busy || !nickname.trim()) return;
    setBusy(true);
    setFailed(false);
    try {
      onImport(await window.tigerDuck.importTimetable(preview.code, nickname, preview.existing?.id));
      dialog.current?.close();
    } catch {
      setFailed(true);
    } finally { setBusy(false); }
  }
  const problems = {
    lookup: messages.class_table_import_lookup_failed,
    own: messages.class_table_import_own_code_message, newer: messages.share_code_needs_update_message,
    damaged: messages.class_table_import_invalid_message, unrelated: messages.class_table_import_no_code_message,
    pairing: messages.desktop_pen_pal_pair_on_phone,
  };
  const openPicker = () => picker.current?.click();
  return <>
    {children?.(openPicker, busy)}
    <button type="button" disabled={busy} onClick={openPicker}>
      <ScanQrCode size={16} aria-hidden="true" /> {messages.class_table_import}
    </button>
    <input hidden ref={picker} type="file" accept="image/*" onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void select(file);
    }} />
    {(preview || problem) && <dialog ref={dialog} className="timetable-import" aria-labelledby="import-title"
      onCancel={event => { if (busy) event.preventDefault(); }}
      onClose={() => { setPreview(undefined); setProblem(undefined); }}>
      <h2 id="import-title">{problem === "pairing" ? problems.pairing : problem ? messages.class_table_import_failed : preview?.existing
        ? formatMessage(messages.class_table_import_replace_title, preview.existing.nickname) : messages.class_table_import}</h2>
      {problem && problem !== "pairing" && <p>{problems[problem]}</p>}
      {preview?.existing && <p>{messages.class_table_import_replace_message}</p>}
      {preview && !preview.existing && <>
        <label>{messages.class_table_nickname}<input disabled={busy} value={nickname} onChange={e => setNickname(e.target.value)} /></label>
        <dl>
          {preview.studentId && <><dt>{messages.sign_in_student_id}</dt><dd>{preview.studentId}</dd></>}
          <dt>{messages.class_table_semester_picker_label}</dt>
          <dd>{new Intl.ListFormat(locale).format(preview.terms.map(({ semester }) => semester.slice(0, 3) + "-" + semester[3]))}</dd>
          <dt>{messages.class_table_import_course_count}</dt>
          <dd>{preview.terms.reduce((sum, term) => sum + term.courseNos.length, 0).toLocaleString(locale)}</dd>
          {preview.sharedAt && <><dt>{messages.class_table_import_shared_at}</dt>
            <dd>{preview.sharedAt.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}</dd></>}
        </dl>
      </>}
      {failed && <p role="alert">{messages.class_table_import_lookup_failed}</p>}
      <footer><button disabled={busy} onClick={() => dialog.current?.close()}>{problem ? messages.action_confirm : messages.action_cancel}</button>
        {preview && <button disabled={busy || !nickname.trim()} onClick={() => void confirm()}>{preview.existing ? messages.action_update : messages.action_import}</button>}</footer>
    </dialog>}
  </>;
}
