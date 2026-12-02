import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { scoreSemesterHeading, type ScoreHistoryResult, type ScoreSemester } from "../../../shared/score-history";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
import "./score-history.css";

const rankingScopes = ["semester", "cumulative"] as const;
type RankingScope = (typeof rankingScopes)[number];
type ScoreHistoryPageProps = SchoolPageProps & { toolbarHost?: HTMLDivElement | null };

export function ScoreHistoryPage({ studentId, onLogin, toolbarHost }: ScoreHistoryPageProps) {
  if (!studentId) return <LoginRequired messageKey="score_sign_in_required_message" onLogin={onLogin} />;
  return <ScoreHistory key={studentId} onLogin={onLogin} toolbarHost={toolbarHost} />;
}

function ScoreHistory({ onLogin, toolbarHost }: Omit<ScoreHistoryPageProps, "studentId">) {
  const { messages } = useLocalization();
  const [scope, setScope] = useState<RankingScope>("semester");
  const help = messages.desktop_score_ranking_scope_help;

  return (
    <>
      {toolbarHost && createPortal(
        <div
          className="score-ranking-scope"
          role="radiogroup"
          aria-label={messages.desktop_score_ranking_scope_label}
          aria-description={help}
          title={help}
        >
          {rankingScopes.map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="score-ranking-scope"
                checked={scope === value}
                onChange={() => setScope(value)}
              />
              <span>{messages[`score_scope_${value}`]}</span>
            </label>
          ))}
        </div>,
        toolbarHost,
      )}
      <ScoreHistoryContent onLogin={onLogin} scope={scope} />
    </>
  );
}

function ScoreHistoryContent({ onLogin, scope }: Pick<SchoolPageProps, "onLogin"> & { scope: RankingScope }) {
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
    ? <ScoreSemesters semesters={history.semesters} scope={scope} />
    : <p className="empty-state">{messages.desktop_score_empty_title}</p>;
}

function ScoreSemesters({ semesters, scope }: { semesters: ScoreSemester[]; scope: RankingScope }) {
  const { locale, messages } = useLocalization();
  const creditFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, roundingMode: "halfEven" });
  return (
    <div className="score-history">
      {semesters.map((semester, semesterIndex) => {
        const headingId = `score-semester-${semesterIndex}`;
        const { term, courses } = semester;
        const stats = scope === "semester" ? semester : semester.cumulative;
        const { gpa = null, classRank = null } = stats ?? {};
        const heading = scoreSemesterHeading(semester, messages.desktop_score_term_value);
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
            </header>
            <table aria-labelledby={headingId}>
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
