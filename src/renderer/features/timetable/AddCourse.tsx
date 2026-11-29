import { useClassroomDisplay } from "./classroom-display";
import { useEffect, useRef, useState } from "react";
import { Check, Plus, ListFilter } from "lucide-react";
import type { CatalogCourse, CachedTimetable, Timetable } from "../../../shared/timetable";
import { useLocalization } from "../../localization";

import { formatMessage } from "../../components/SyncConflictAlert";
import { admits, CatalogFilters, defaultFilters, slots } from "./CatalogFilters";

interface Props {
  timetable: Timetable;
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

function CatalogDialog({ timetable, onAdd, close }: Props & { close(): void }) {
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

  async function add(number: string) {
    setSaving(true);
    try {
      const add = !addedHere.includes(number);
      onAdd(await window.tigerDuck.setCatalogCourseAdded(timetable.semester, number, add));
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
          return <button key={course.courseNo} className="catalog-result" aria-pressed={added} disabled={(added && !addedHere.includes(course.courseNo)) || saving}
            onClick={() => void add(course.courseNo)}>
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
    <footer><button onClick={close}>{messages.action_close}</button></footer>
  </dialog>;
}
