import { dayLabels } from "./TimetableGrid";
import { useClassroomDisplay } from "./classroom-display";
import { useEffect, useRef, useState } from "react";
import { Check, Plus, ListFilter } from "lucide-react";
import type { CatalogCourse, CachedTimetable, Timetable } from "../../../shared/timetable";
import { useLocalization } from "../../localization";

import { formatMessage } from "../../components/SyncConflictAlert";
import { admits, CatalogFilters, defaultFilters, slots } from "./CatalogFilters";

interface Props {
  timetable: Timetable;
  allowUndo: boolean;
  onAdd(snapshot: CachedTimetable): void;
}

export function AddCourse(props: Props) {
  const { messages } = useLocalization();
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label={messages.add_course_title} title={messages.add_course_title}
      onClick={() => setOpen(true)}><Plus size={18} /></button>
    {open && <CatalogDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function matches(courses: CatalogCourse[], text: string) {
  const query = text.trim().toLowerCase();
  if (!query) return [];
  const numbers = courses.filter(course => course.courseNo.toLowerCase().startsWith(query));
  return numbers.length ? numbers : courses.filter(course =>
    [course.schoolName, course.instructor, course.alternateName, course.alternateInstructor]
      .some(value => value?.toLowerCase().includes(query)));
}

function CatalogDialog({ timetable, onAdd, close, allowUndo }: Props & { close(): void }) {
  const displayRoom = useClassroomDisplay();
  const { messages, locale } = useLocalization();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<CatalogCourse[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [addedHere, setAddedHere] = useState<string[]>([]);
  const [filters, setFilters] = useState(defaultFilters);
  const [showFilters, setShowFilters] = useState(false);
  const conflictDialog = useRef<HTMLDialogElement>(null);
  const [conflictMessage, setConflictMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setCatalog(undefined);
    setFailed(false);
    void window.tigerDuck.getCourseCatalog(timetable.semester).then(
      rows => { if (active) setCatalog(rows); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [timetable.semester, locale, attempt]);

  async function add(course: CatalogCourse) {
    const number = course.courseNo;
    setSaving(true);
    try {
      const add = !addedHere.includes(number);
      const result = await window.tigerDuck.setCatalogCourseAdded(timetable.semester, number, add);
      if ("existing" in result) {
        setConflictMessage(formatMessage(messages.class_table_conflict_add_failed_message, course.schoolName,
          messages[dayLabels[result.weekday]], result.period, ...result.existing));
        conflictDialog.current?.showModal();
        return;
      }
      onAdd(result);
      setAddedHere(current => add ? [...current, number] : current.filter(item => item !== number));
    }
    catch { setFailed(true); }
    finally { setSaving(false); }
  }
  const occupied = timetable.courses.map(course => ({ course, slots: new Set(slots(course)) }));
  const found = matches((catalog ?? []).filter(course => admits(course, filters)), query).flatMap(course => {
    const added = timetable.courses.some(row => row.courseNo === course.courseNo);
    const meetings = slots(course);
    const conflicts = added ? [] : occupied.filter(entry => meetings.some(slot => entry.slots.has(slot)))
      .map(entry => entry.course.schoolName);
    return filters.hideConflicts && conflicts.length ? [] : [{ course, added, conflicts }];
  });
  return <dialog ref={dialog} className="catalog-dialog" aria-labelledby="catalog-title" onClose={close}>
    <header><h2 id="catalog-title">{messages.add_course_title}</h2>
      <input type="search" aria-label={messages.add_course_placeholder} placeholder={messages.add_course_placeholder}
        value={query} onChange={event => setQuery(event.target.value)} />
      <button aria-label={messages.course_search_filters} aria-expanded={showFilters}
        onClick={() => setShowFilters(value => !value)}><ListFilter size={18} /></button>
      {showFilters && <CatalogFilters catalog={catalog ?? []} filters={filters} change={setFilters}
        busy={new Set(timetable.courses.flatMap(slots))} />}
    </header>
    <section>
      {failed ? <p role="alert">{messages.error_courses_unavailable} <button onClick={() => setAttempt(n => n + 1)}>
        {messages.action_retry}</button></p> : !catalog ? <p role="status">{messages.add_course_searching}</p> :
        !found.length ? <p>{query.trim() ? messages.add_course_not_found : messages.add_course_placeholder}</p> :
        found.map(({ course, added, conflicts }) => {
          return <button key={course.courseNo} className="catalog-result" aria-pressed={added} disabled={(added && (!allowUndo || !addedHere.includes(course.courseNo))) || saving}
            onClick={() => void add(course)}>
            <span><strong>{course.schoolName}{course.alternateName && course.alternateName !== course.schoolName
              ? ` (${course.alternateName})` : ""}</strong>
              <small>{formatMessage(messages.add_course_result_meta, course.courseNo, course.instructor, course.credits)}</small>
              <small>{[...new Set(course.meetings.map(meeting => displayRoom(meeting.room)))].filter(Boolean).join(", ")}</small>
              <small>{slots(course).join(", ")}</small>
              {!!conflicts.length && <small>{formatMessage(messages.course_search_conflicts_with,
                new Intl.ListFormat(locale).format(conflicts))}</small>}
            </span>
            {added ? <Check aria-label={messages.add_course_added} size={18} /> : <Plus size={18} />}
          </button>;
        })}
    </section>
    <dialog ref={conflictDialog} role="alertdialog" className="confirm-alert" aria-labelledby="catalog-conflict-title"
      onClose={event => event.stopPropagation()}>
      <h2 id="catalog-conflict-title">{messages.class_table_conflict_add_failed_title}</h2>
      <p>{conflictMessage}</p>
      <button onClick={() => conflictDialog.current?.close()}>{messages.action_confirm}</button>
    </dialog>
    <footer><button onClick={close}>{messages.action_close}</button></footer>
  </dialog>;
}
