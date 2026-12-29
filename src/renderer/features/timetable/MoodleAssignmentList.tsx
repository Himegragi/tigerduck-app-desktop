import { ExternalLink, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import type { CourseMoodleAssignment } from "../../../shared/assignments";
import { useLocalization } from "../../localization";

export function MoodleAssignmentList({ items }: { items: CourseMoodleAssignment[] }) {
  const { messages, locale } = useLocalization();
  // Mac's TimelineView redraws due order and badges every minute from opening, even offline.
  const [, setMinute] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setMinute(minute => minute + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = Date.now();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const rows = [...items].sort((a, b) => {
    if (a.dueAt === null && b.dueAt === null) return a.title.localeCompare(b.title, locale, { numeric: true });
    if (a.dueAt === null) return 1;
    if (b.dueAt === null) return -1;
    if ((a.dueAt >= now) !== (b.dueAt >= now)) return a.dueAt >= now ? -1 : 1;
    return a.dueAt >= now ? a.dueAt - b.dueAt : b.dueAt - a.dueAt;
  });
  return <div className="course-assignments">
    {rows.map(({ cmid, title, dueAt, submission }) => {
      let status;
      if (submission?.status === "graded") {
        status = messages.assignment_status_submitted;
      } else if (submission?.status === "submitted") {
        status = dueAt !== null && submission.submittedAt !== null && submission.submittedAt > dueAt
          ? messages.assignment_status_submitted_late : messages.assignment_status_submitted;
      } else if (submission && dueAt !== null && dueAt < now) status = messages.assignment_status_overdue;
      return <button type="button" key={cmid}
        onClick={() => void window.tigerDuck.openCourseMoodleAssignment(cmid).catch(() => {})}>
        <FileText size={18} aria-hidden="true" />
        <span>{title}<small>{status}</small><small aria-hidden={dueAt === null || undefined}>
          {dueAt === null ? "\u2014" : date.format(dueAt)}
        </small></span>
        <ExternalLink size={14} aria-hidden="true" />
      </button>;
    })}
  </div>;
}
