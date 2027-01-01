import type { CourseSyllabus } from "../../../shared/course-syllabus";
import { useLocalization } from "../../localization";

interface Part { label: string; percent?: number; detail?: string }

function trailingShare(text: string) {
  if (text.length > 200 || /\d[%％]?\s*[-－~～〜至到]\s*\d/.test(text)) return undefined;
  const match = text.match(/^(.*?)[\s:：=－-]*[(（]?(\d{1,3}(?:\.\d+)?)\s*[%％][)）]?$/u);
  return match && { label: match[1].trim(), percent: Number(match[2]) };
}

function gradingParts(grading: string) {
  const parts: Part[] = [];
  for (const piece of grading.split(/[\n;；,，、]/).map(text => text.trim()).filter(Boolean)) {
    const part = trailingShare(piece);
    if (!part) return undefined;
    const label = part.label.replace(/^(?:\d{1,2}[.)]|[(（]\d{1,2}[)）]|[-•‧・*])\s*/, "");
    if (!label || label.length > 20) return undefined;
    parts.push({ label, percent: part.percent });
  }
  return parts.some(part => part.percent) ? parts : undefined;
}

const colors = ["#3688cc", "#d97932", "#4c9962", "#976cc1", "#278e91", "#cf6966", "#b5963a", "#45a6b2"];

function Breakdown({ parts }: { parts: Part[] }) {
  return <>
    <div className="syllabus-bar" aria-hidden="true">{parts.map((part, index) => part.percent ?
      <span key={index} style={{ flexGrow: part.percent, backgroundColor: colors[index % colors.length] }} /> : null)}</div>
    {parts.map(({ label, percent, detail }, index) => <div className="syllabus-share" key={index}>
      <i aria-hidden="true" style={{ backgroundColor: percent ? colors[index % colors.length] : undefined }} />
      <span>{label}{detail && ` · ${detail}`}</span>{percent !== undefined && <strong>{percent}%</strong>}
    </div>)}
  </>;
}

export function CourseSyllabusView({ syllabus }: { syllabus: CourseSyllabus }) {
  const { messages: m } = useLocalization();
  const grading = gradingParts(syllabus.grading);
  const labels = [m.course_detail_syllabus_lecture, m.course_detail_syllabus_group_discussion,
    m.course_detail_syllabus_case_study, m.course_detail_syllabus_practical];
  const methods: Part[] = syllabus.methods.flatMap((percent, index) => percent ? [{ label: labels[index], percent }] : []);
  if (syllabus.other) {
    const share = trailingShare(syllabus.other);
    methods.push({ label: m.course_detail_syllabus_other, detail: share ? share.label : syllabus.other, percent: share?.percent });
  }
  const details = [[m.course_detail_syllabus_content, syllabus.content], [m.course_detail_syllabus_references, syllabus.references],
    [m.course_detail_syllabus_notes, syllabus.notes], [m.course_detail_syllabus_objectives, syllabus.objectives]].filter(([, text]) => text);
  return <div className="course-syllabus">
    {syllabus.grading && <section><h3>{m.course_detail_syllabus_grading}</h3>
      {grading ? <Breakdown parts={grading} /> : <p>{syllabus.grading}</p>}</section>}
    {syllabus.outline && <section><h3>{m.course_detail_syllabus_outline}</h3><p>{syllabus.outline}</p></section>}
    {methods.length > 0 && <section><h3>{m.course_detail_syllabus_method}</h3><Breakdown parts={methods} /></section>}
    {details.length > 0 && <section>{details.map(([label, text]) =>
      <details key={label}><summary>{label}</summary><p>{text}</p></details>)}</section>}
    {syllabus.website && <a href={syllabus.website} onClick={event => {
      event.preventDefault();
      void window.tigerDuck.openCourseWebsite(event.currentTarget.href);
    }}>{m.course_detail_syllabus_website} ↗</a>}
  </div>;
}
