import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";
import { scoreSemesterHeading, type ScoreHistoryResult, type ScoreSemester } from "../../../shared/score-history";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
import "./score-history.css";

export function ScoreHistoryPage({ studentId, onLogin }: SchoolPageProps) {
  if (!studentId) return <LoginRequired messageKey="score_sign_in_required_message" onLogin={onLogin} />;
  return <ScoreHistory key={studentId} onLogin={onLogin} />;
}

function ScoreHistory({ onLogin }: Pick<SchoolPageProps, "onLogin">) {
  const { messages } = useLocalization();
  const [history, setHistory] = useState<ScoreHistoryResult>();

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getScoreHistory().then(
      (result) => { if (active) setHistory(result); },
      () => { if (active) setHistory({ error: "failed" }); },
    );
    return () => { active = false; };
  }, []);

  if (!history) {
    return <div className="empty-state"><progress aria-label={messages.desktop_score_title} /></div>;
  }
  if ("error" in history) {
    if (history.error === "session-expired") {
      return <LoginRequired messageKey="score_error_sign_in_expired" onLogin={onLogin} />;
    }
    const message = history.error === "parse-failed" ? messages.score_error_parse_failed : messages.score_error_load_failed;
    return <p className="score-error" role="alert">{message}</p>;
  }
  return history.semesters.length
    ? <ScoreSemesters semesters={history.semesters} />
    : <p className="empty-state">{messages.desktop_score_empty_title}</p>;
}

function ScoreSemesters({ semesters }: { semesters: ScoreSemester[] }) {
  const { locale, messages } = useLocalization();
  const [expansionByTerm, setExpansionByTerm] = useState(() => new Map<string, boolean>());
  const creditFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, roundingMode: "halfEven" });
  return (
    <div className="score-history">
      {semesters.map((semester, semesterIndex) => {
        const headingId = `score-semester-${semesterIndex}`;
        const tableId = `${headingId}-courses`;
        const { term, courses, gpa, classRank } = semester;
        const heading = scoreSemesterHeading(semester, messages.desktop_score_term_value);
        const expanded = expansionByTerm.get(term) ?? semesterIndex === 0;
        const Chevron = expanded ? ChevronUp : ChevronDown;
        return (
          <section className="score-semester" key={term} aria-labelledby={headingId}>
            <header className="score-semester-header">
              <h2 id={headingId}>{heading}</h2>
              {(gpa !== null || classRank !== null) && (
                <div className="score-semester-stats">
                  {gpa !== null && <span>{messages.desktop_score_gpa_label} {gpa.toFixed(2)}</span>}
                  {classRank !== null && <span>#{classRank}</span>}
                </div>
              )}
              <button
                type="button"
                className="score-semester-toggle"
                aria-labelledby={headingId}
                aria-expanded={expanded}
                aria-controls={tableId}
                onClick={() => setExpansionByTerm(previous => new Map(previous).set(term, !expanded))}
              >
                <Chevron size={16} aria-hidden="true" />
              </button>
            </header>
            <table id={tableId} aria-labelledby={headingId} hidden={!expanded}>
              <thead>
                <tr>
                  <th scope="col">{messages.desktop_score_course_column}</th>
                  <th scope="col">{messages.course_detail_credits_label}</th>
                  <th scope="col">{messages.desktop_score_grade_column}</th>
                </tr>
              </thead>
              <tbody>
                {courses.map(({ code, name, credits, grade, passed, remark }, index) => (
                  <tr key={index}>
                    <td>
                      {name}
                      {(code || remark) && (
                        <div className="score-course-details">
                          {code && <code>{code}</code>}
                          {code && remark && " "}
                          {remark}
                        </div>
                      )}
                    </td>
                    <td>{credits === null ? "—" : creditFormat.format(credits)}</td>
                    <td className={passed ? undefined : "score-grade-failed"}>
                      {grade || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}
