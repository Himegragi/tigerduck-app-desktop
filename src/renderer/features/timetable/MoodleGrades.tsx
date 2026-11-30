import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import { useState } from "react";
import type { MoodleGrade, MoodleGradeReport } from "../../../shared/moodle-grades";
import { useLocalization } from "../../localization";
import "./moodle-grades.css";

function Score({ item }: { item: MoodleGrade }) {
  return <dd>{item.grade}{item.maximum !== undefined && <small> / {item.maximum}</small>}</dd>;
}

function GradeRow({ item }: { item: MoodleGrade }) {
  const [expanded, setExpanded] = useState(false);
  const { messages } = useLocalization();
  const [menu, setMenu] = useState<{ position: ContextMenuPosition; container?: HTMLElement }>();
  const activity = item.activity;
  return <div className="moodle-grade-row" tabIndex={activity && !item.feedback ? 0 : undefined}
    onContextMenu={event => {
      if (!activity) return;
      event.preventDefault();
      setMenu({ position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined });
    }}>
    <dt>{item.feedback
      ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span> {item.name}
      </button> : item.name}</dt>
    <Score item={item} />
    {menu && activity && <ContextMenu {...menu} label={item.name} onClose={() => setMenu(undefined)}
      entries={[{ label: messages.desktop_action_open_in_moodle,
        onSelect: () => void window.tigerDuck.openMoodleActivity(activity).catch(() => {}) }]} />}
    {expanded && item.feedback && <dd className="grade-feedback">{item.feedback}</dd>}
  </div>;
}

export function MoodleGrades({ report }: { report: MoodleGradeReport }) {
  const { messages } = useLocalization();
  return <dl className="moodle-grades">
    {report.total && <div className="moodle-grade-total">
      <dt>{messages.score_credit_total}</dt>
      <Score item={report.total} />
    </div>}
    {report.items.map(item => <GradeRow key={item.id} item={item} />)}
  </dl>;
}
