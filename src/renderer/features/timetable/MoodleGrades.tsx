import type { MoodleGrade, MoodleGradeReport } from "../../../shared/moodle-grades";
import { useLocalization } from "../../localization";
import "./moodle-grades.css";

function Score({ item }: { item: MoodleGrade }) {
  return <dd>{item.grade}{item.maximum !== undefined && <small> / {item.maximum}</small>}</dd>;
}

export function MoodleGrades({ report }: { report: MoodleGradeReport }) {
  const { messages } = useLocalization();
  return <dl className="moodle-grades">
    {report.total && <div className="moodle-grade-total">
      <dt>{messages.score_credit_total}</dt>
      <Score item={report.total} />
    </div>}
    {report.items.map(item => <div key={item.id}>
      <dt>{item.name}</dt>
      <Score item={item} />
    </div>)}
  </dl>;
}
