import { useCallback, useEffect, useState } from "react";
import type { ScoreHistoryResult, ScoreSemester } from "../../../shared/score-history";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { RefreshButton } from "../../components/RefreshButton";
import { useGlobalRefresh } from "../../global-refresh";
import { useLocalization } from "../../localization";
import "./score-history.css";

export function ScoreHistoryPage({ studentId, onLogin }: SchoolPageProps) {
  if (!studentId) return <LoginRequired messageKey="score_sign_in_required_message" onLogin={onLogin} />;
  return <ScoreHistory key={studentId} onLogin={onLogin} />;
}

function ScoreHistory({ onLogin }: Pick<SchoolPageProps, "onLogin">) {
  const { messages } = useLocalization();
  const [readId, setReadId] = useState(0);
  const [response, setResponse] = useState<{
    readId: number;
    error?: Extract<ScoreHistoryResult, { error: string }>["error"];
    semesters?: ScoreSemester[];
  }>();
  const refreshing = response?.readId !== readId;

  useEffect(() => {
    let active = true;
    async function read() {
      const history = await window.tigerDuck.getScoreHistory()
        .catch((): ScoreHistoryResult => ({ error: "failed" }));
      if (!active) return;
      setResponse((previous) => ({
        readId,
        error: "error" in history ? history.error : undefined,
        semesters: "semesters" in history ? history.semesters : previous?.semesters,
      }));
    }
    void read();
    return () => { active = false; };
  }, [readId]);

  const refresh = useCallback(() => {
    if (!refreshing) setReadId(readId + 1);
  }, [readId, refreshing]);
  useGlobalRefresh(refresh);

  const { error, semesters } = response ?? {};
  const errorMessage = error === "parse-failed" ? messages.score_error_parse_failed : messages.score_error_load_failed;
  return (
    <>
      <div className="score-refresh">
        <RefreshButton disabled={refreshing} onRefresh={refresh} />
      </div>
      {error === "session-expired" ? (
        <LoginRequired messageKey="score_error_sign_in_expired" onLogin={onLogin} />
      ) : (
        <>
          {error && <p className="score-error" role="alert">{errorMessage}</p>}
          {!response &&
            <div className="empty-state"><progress aria-label={messages.desktop_score_title} /></div>}
          {!!semesters?.length && <ScoreSemesters semesters={semesters} />}
          {semesters?.length === 0 && !error && <p className="empty-state">{messages.desktop_score_empty_title}</p>}
        </>
      )}
    </>
  );
}

function ScoreSemesters({ semesters }: { semesters: ScoreSemester[] }) {
  const { locale, messages } = useLocalization();
  const creditFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  return (
    <div className="score-history">
      {semesters.map(({ term, courses }, semesterIndex) => {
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
