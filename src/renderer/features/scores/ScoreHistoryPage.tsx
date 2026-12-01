import { useEffect, useState } from "react";
import type { ScoreHistoryResult } from "../../../shared/score-history";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
import "./score-history.css";

export function ScoreHistoryPage({ studentId, onLogin }: SchoolPageProps) {
  if (!studentId) return <LoginRequired messageKey="score_sign_in_required_message" onLogin={onLogin} />;
  return <ScoreHistory key={studentId} onLogin={onLogin} />;
}

function ScoreHistory({ onLogin }: Pick<SchoolPageProps, "onLogin">) {
  const { locale, messages } = useLocalization();
  const [result, setResult] = useState<ScoreHistoryResult>();

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let retryDelay = 1500;
    async function read() {
      const history = await window.tigerDuck.getScoreHistory()
        .catch((): ScoreHistoryResult => ({ error: "failed" }));
      if (!active) return;
      setResult(history);
      if ("error" in history && history.error === "parse-failed") {
        timer = window.setTimeout(() => { void read(); }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30_000);
      }
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  if (!result) {
    return <div className="empty-state"><progress aria-label={messages.desktop_score_title} /></div>;
  }
  if ("error" in result) {
    if (result.error === "session-expired") {
      return <LoginRequired messageKey="score_error_sign_in_expired" onLogin={onLogin} />;
    }
    const errorMessage = result.error === "parse-failed" ? messages.score_error_parse_failed : messages.score_error_load_failed;
    return <p className="empty-state" role="alert">{errorMessage}</p>;
  }
  if (result.semesters.length === 0) {
    return <p className="empty-state">{messages.desktop_score_empty_title}</p>;
  }

  const creditFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  return (
    <div className="score-history">
      {result.semesters.map(({ term, courses }, semesterIndex) => {
        const headingId = `score-semester-${semesterIndex}`;
        const heading = term.length === 4
          ? messages.desktop_score_term_value.replace(/%([12])\$s/g, (_, part) =>
            part === "1" ? term.slice(0, 3) : term.slice(3))
          : term;
        return (
          <section className="score-semester" key={term} aria-labelledby={headingId}>
            <h2 id={headingId}>{heading}</h2>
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
