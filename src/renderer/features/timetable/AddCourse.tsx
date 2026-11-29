import { useEffect, useRef, useState } from "react";
import { Check, Plus } from "lucide-react";
import type { CatalogCourse, CachedTimetable, Timetable } from "../../../shared/timetable";
import { useLocalization } from "../../localization";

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
  const { messages, locale } = useLocalization();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<CatalogCourse[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
    try { onAdd(await window.tigerDuck.addCatalogCourse(timetable.semester, number)); }
    catch { setFailed(true); }
    finally { setSaving(false); }
  }
  const found = matches(catalog ?? [], query);
  return <dialog ref={dialog} className="catalog-dialog" aria-labelledby="catalog-title" onClose={close}>
    <header><h2 id="catalog-title">{messages.add_course_title}</h2>
      <input type="search" aria-label={messages.add_course_placeholder} placeholder={messages.add_course_placeholder}
        value={query} onChange={event => setQuery(event.target.value)} />
    </header>
    <section>
      {failed ? <p role="alert">{messages.error_courses_unavailable} <button onClick={() => setAttempt(n => n + 1)}>
        {messages.action_retry}</button></p> : !catalog ? <p role="status">{messages.add_course_searching}</p> :
        !found.length ? <p>{query.trim() ? messages.add_course_not_found : messages.add_course_placeholder}</p> :
        found.map(course => {
          const added = timetable.courses.some(row => row.courseNo === course.courseNo);
          return <button key={course.courseNo} className="catalog-result" disabled={added || saving}
            onClick={() => void add(course.courseNo)}>
            <span><strong>{course.schoolName}</strong><small>{course.courseNo} · {course.instructor}</small></span>
            {added ? <Check aria-label={messages.add_course_added} size={18} /> : <Plus size={18} />}
          </button>;
        })}
    </section>
    <footer><button onClick={close}>{messages.action_done}</button></footer>
  </dialog>;
}
