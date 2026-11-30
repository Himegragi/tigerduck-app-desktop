import type { CourseMember } from "../../../shared/course-members";
import { useLocalization } from "../../localization";

export function MoodleMemberList({ members, onSelect, selectedId, origin }: { members: CourseMember[]; onSelect: (member: CourseMember) => void;
  selectedId?: number; origin: React.RefObject<HTMLButtonElement | null> }) {
  const { messages } = useLocalization();
  const labels: Record<string, string> = {
    editingteacher: messages.course_detail_instructor_label,
    teacher: messages.course_members_tas,
    auditor_student: messages.course_members_auditors,
    student: messages.course_members_students,
  };
  const groups = Map.groupBy(members, member => member.role.shortName);
  return <div className="course-member-list">
    {Array.from(groups, ([role, people]) => <section key={role}>
      <h3>{Object.hasOwn(labels, role) ? labels[role] : people[0].role.name} {people.length}</h3>
      <ul>{people.map(person => <li key={person.id}>
        <button type="button" ref={person.id === selectedId ? origin : undefined} onClick={() => onSelect(person)}>{person.name}{person.isMe && <> <strong>{messages.course_member_me}</strong></>}
        {person.studentId && <> <small>{person.studentId}</small></>}
      </button></li>)}</ul>
    </section>)}
  </div>;
}
