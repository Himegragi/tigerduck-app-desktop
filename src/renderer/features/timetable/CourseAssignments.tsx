import { ExternalLink, FileText } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AssignmentPersonalMarks } from "../../../shared/assignment-personal-marks";
import { isAssignmentComplete, type AssignmentRefresh, type AssignmentSnapshot } from "../../../shared/assignments";
import { useGlobalRefresh } from "../../global-refresh";
import { useLocalization } from "../../localization";
import { refreshAssignments } from "../../window-return";
import "./course-assignments.css";
import { isFresh } from "./useMoodlePage";

export function CourseAssignments({ semester, courseNo }: { semester: string; courseNo: string }) {
  const { locale, messages } = useLocalization();
  const [snapshot, setSnapshot] = useState<AssignmentSnapshot>();
  const [marks, setMarks] = useState<AssignmentPersonalMarks>();
  const [refresh, setRefresh] = useState<Promise<AssignmentRefresh>>();
  useGlobalRefresh(useCallback(({ assignments }) => setRefresh(assignments), []));

  useEffect(() => {
    let active = true;
    async function load() {
      if (!refresh) {
        const cached = await window.tigerDuck.getCachedAssignments().catch(() => undefined);
        if (!active) return;
        if (cached) setSnapshot(cached);
        // Read within Mac's five minutes, they are not read again for opening a course.
        if (isFresh(Date.parse(cached?.lastUpdatedAt ?? ""))) return;
      }
      const result = await (refresh ?? refreshAssignments()).catch(() => undefined);
      if (active && result?.snapshot) setSnapshot(result.snapshot);
    }
    void load();
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    let revision = 0;
    function load() {
      const requested = ++revision;
      void window.tigerDuck.getAssignmentPersonalMarks().then((saved) => {
        if (revision === requested) setMarks(saved);
      }).catch(() => {});
    }
    const unsubscribe = window.tigerDuck.onAssignmentMarksSynced(load);
    load();
    return () => { revision++; unsubscribe(); };
  }, [refresh]);

  if (!snapshot || !marks || (snapshot.semester && snapshot.semester !== semester)) return null;
  const items = snapshot.items.filter((item) =>
    item.courseNo === courseNo && !isAssignmentComplete(item) && !marks[item.id])
    .sort((a, b) => {
      if (a.dueAt === null && b.dueAt === null) return a.title.localeCompare(b.title, locale, { numeric: true });
      return (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity);
    });
  if (!items.length) return null;
  const date = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "Asia/Taipei" });
  return (
    <section className="course-assignments" aria-labelledby="course-assignments-title">
      <h3 id="course-assignments-title">{messages.course_detail_incomplete_assignments}</h3>
      {items.map(({ id, title, dueAt }) => (
        <button type="button" key={id} onClick={() => void window.tigerDuck.openAssignmentInMoodle(id).catch(() => {})}>
          <FileText size={18} aria-hidden="true" />
          <span>{title}
            <small className={dueAt !== null && dueAt < Date.now() ? "overdue" : undefined}
              aria-hidden={dueAt === null || undefined}>
              {messages.course_detail_due_prefix.replace("%1$s", dueAt === null ? "—" : date.format(dueAt))}
            </small>
          </span>
          <ExternalLink size={14} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}
