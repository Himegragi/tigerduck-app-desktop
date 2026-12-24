import { useRef, useState } from "react";
import { X } from "lucide-react";
import type { CourseMember } from "../../../shared/course-members";
import { memberDepartmentKey } from "../../../shared/localization.mjs";
import { useLocalization } from "../../localization";

export function MoodleMemberList({ members, onSelect, selectedId, origin }: { members: CourseMember[]; onSelect: (member: CourseMember) => void;
  selectedId?: number; origin: React.RefObject<HTMLButtonElement | null> }) {
  const { messages } = useLocalization();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const labels: Record<string, string> = {
    editingteacher: messages.course_detail_instructor_label,
    teacher: messages.course_members_tas,
    auditor_student: messages.course_members_auditors,
    student: messages.course_members_students,
  };
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle ? members.filter(member => {
    const department = memberDepartmentKey(member.studentId);
    return [member.name, member.studentId, department ? messages[department] : ""]
      .some(field => field.toLocaleLowerCase().includes(needle));
  }) : members;
  const groups = Map.groupBy(matches, member => member.role.shortName);
  return <div className="course-member-list">
    {members.length > 0 && <div className="course-member-search">
      <input ref={search} type="search" aria-label={messages.action_search} placeholder={messages.action_search}
        value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" aria-label={messages.action_clear_text} onClick={() => {
        setQuery("");
        search.current?.focus();
      }}><X size={16} aria-hidden="true" /></button>}
    </div>}
    {needle && !matches.length && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
    {Array.from(groups, ([role, people]) => <section key={role}>
      <h3>{Object.hasOwn(labels, role) ? labels[role] : people[0].role.name} {people.length}</h3>
      {/* As on Mac, the student's own row comes first in its section, also among search results. */}
      <ul>{people.toSorted((a, b) => Number(b.isMe) - Number(a.isMe)).map(person => <li key={person.id}>
        <button type="button" ref={person.id === selectedId ? origin : undefined} onClick={() => onSelect(person)}>{person.name}{person.isMe && <> <strong>{messages.course_member_me}</strong></>}
        {person.studentId && <> <small>{person.studentId}</small></>}
      </button></li>)}</ul>
    </section>)}
  </div>;
}
