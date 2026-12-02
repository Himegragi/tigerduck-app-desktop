import { ChartNoAxesColumn, ChevronDown, ChevronUp, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { scoreHistoryErrorMessages, scoreSemesterHeading, type ScoreHistoryData, type ScoreHistoryError, type ScoreHistorySnapshot, type ScoreRankingScope } from "../../../shared/score-history";
import { LoginRequired, type SchoolPageProps, SchoolSessionExpiredPrompt } from "../../components/LoginRequired";
import { RefreshButton } from "../../components/RefreshButton";
import { formatMessage } from "../../components/SyncConflictAlert";
import { SyncStatusDot } from "../../components/SyncStatusDot";
import { useLocalization } from "../../localization";
import { useSyncStatus } from "../../sync-status";
import { GpaTrendCard } from "./GpaTrendCard";
import { scoreGpaStats } from "./score-gpa";
import "./score-history.css";

const relativeUnits = [
  ["year", 365 * 86400], ["month", 30 * 86400], ["week", 7 * 86400], ["day", 86400],
  ["hour", 3600], ["minute", 60], ["second", 1],
] as const;

function relativeUpdatedAt(lastUpdatedAt: string, locale: string) {
  const seconds = (Date.parse(lastUpdatedAt) - Date.now()) / 1000;
  const [unit, size] = relativeUnits.find(([, size]) => Math.abs(seconds) >= size) ?? ["second", 1];
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(Math.trunc(seconds / size), unit);
}

const rankingScopes: ScoreRankingScope[] = ["semester", "cumulative"];
type ScoreHistoryPageProps = SchoolPageProps & { toolbarHost?: HTMLDivElement | null; subtitleHost?: HTMLDivElement | null };

export function ScoreHistoryPage({ studentId, onLogin, toolbarHost, subtitleHost }: ScoreHistoryPageProps) {
  if (!studentId) return <LoginRequired messageKey="score_sign_in_required_message" onLogin={onLogin} />;
  return <ScoreHistory key={studentId} onLogin={onLogin} toolbarHost={toolbarHost} subtitleHost={subtitleHost} />;
}

function ScoreHistory({ onLogin, toolbarHost, subtitleHost }: Omit<ScoreHistoryPageProps, "studentId">) {
  const { messages } = useLocalization();
  const syncStatus = useSyncStatus();
  const [scope, setScope] = useState<ScoreRankingScope>("semester");
  const [snapshot, setSnapshot] = useState<ScoreHistorySnapshot>();
  const [error, setError] = useState<ScoreHistoryError>();
  const [request, setRequest] = useState<"open" | "refresh" | null>("open");
  const help = messages.desktop_score_ranking_scope_help;

  useEffect(() => {
    if (!request) return;
    let active = true;
    async function load() {
      if (request === "open") {
        const cached = await window.tigerDuck.getCachedScoreHistory().catch(() => undefined);
        if (!active) return;
        setSnapshot(cached);
      }
      const result = await (request === "refresh"
        ? window.tigerDuck.refreshScoreHistory()
        : window.tigerDuck.getScoreHistory()).catch(() => ({ error: "failed" } as const));
      if (!active) return;
      if ("error" in result) setError(result.error);
      else setSnapshot(result);
      setRequest(null);
    }
    void load();
    return () => { active = false; };
  }, [request]);

  return (
    <>
      {toolbarHost && createPortal(
        <div className="sync-toolbar">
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
          </div>
          <SyncStatusDot status={syncStatus} services={["scoreSystem"]} lastSyncedAt={snapshot?.lastUpdatedAt} scopeToServices />
          <RefreshButton
            refreshing={request !== null}
            help={messages.desktop_score_refresh_help.replace("⌘R", "Ctrl+R")}
            onRefresh={() => {
              setError(undefined);
              setRequest("refresh");
            }}
          />
        </div>,
        toolbarHost,
      )}
      <ScoreHistoryContent
        onLogin={onLogin}
        scope={scope}
        subtitleHost={subtitleHost}
        snapshot={snapshot}
        error={error}
        refreshing={request !== null}
      />
    </>
  );
}

function ScoreHistoryContent({ onLogin, scope, subtitleHost, snapshot, error, refreshing }:
  Pick<ScoreHistoryPageProps, "onLogin" | "subtitleHost"> & {
    scope: ScoreRankingScope;
    snapshot?: ScoreHistorySnapshot;
    error?: ScoreHistoryError;
    refreshing: boolean;
  }
) {
  const { locale, messages } = useLocalization();

  const hasContent = snapshot && (snapshot.semesters.length > 0 || Boolean(snapshot.rankings?.length));
  return <>
    {snapshot && subtitleHost && createPortal(
      <p className="score-subtitle">{formatMessage(messages.desktop_score_cached_value,
        relativeUpdatedAt(snapshot.lastUpdatedAt, locale))}</p>, subtitleHost)}
    {error === "session-expired" ? <SchoolSessionExpiredPrompt onLogin={onLogin} /> : error && (
      <p className="school-service-error" role="alert">
        <TriangleAlert size={16} aria-hidden="true" />
        {messages[scoreHistoryErrorMessages[error]]}
      </p>
    )}
    {hasContent ? <ScoreSemesters data={snapshot} scope={scope} /> : refreshing ? (
      <div className="empty-state"><progress aria-label={messages.desktop_score_title} /></div>
    ) : <ScoreEmptyState />}
  </>;
}

function ScoreEmptyState() {
  const { messages } = useLocalization();
  return (
    <div className="empty-state">
      <ChartNoAxesColumn size={30} aria-hidden="true" />
      <h2>{messages.desktop_score_empty_title}</h2>
      <p>{messages.desktop_score_empty_hint.replace(/⌘\s*/g, "Ctrl+")}</p>
    </div>
  );
}

function ScoreSemesters({ data, scope }: { data: ScoreHistoryData; scope: ScoreRankingScope }) {
  const { locale, messages } = useLocalization();
  const [expansionByTerm, setExpansionByTerm] = useState(() => new Map<string, boolean>());
  const creditFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, roundingMode: "halfEven" });
  const { semesters } = data;
  const statsByTerm = scoreGpaStats(data, scope);
  return (
    <div className="score-history">
      {statsByTerm.size > 0 && <GpaTrendCard statsByTerm={statsByTerm} />}
      {semesters.map((semester, semesterIndex) => {
        const headingId = `score-semester-${semesterIndex}`;
        const tableId = `${headingId}-courses`;
        const { term, courses } = semester;
        const { gpa = null, classRank = null, isProvisional } = statsByTerm.get(term) ?? {};
        const heading = scoreSemesterHeading(semester, messages.desktop_score_term_value);
        const expanded = expansionByTerm.get(term) ?? semesterIndex === 0;
        const Chevron = expanded ? ChevronUp : ChevronDown;
        return (
          <section className="score-semester" key={term} aria-labelledby={headingId}>
            <header className="score-semester-header">
              <h2 id={headingId}>{heading}</h2>
              {(gpa !== null || classRank !== null) && (
                <div className="score-semester-stats">
                  {gpa !== null && (
                    <span>{messages.desktop_score_gpa_label} {gpa.toFixed(2)}
                      {isProvisional && ` · ${messages.score_gpa_provisional}`}
                    </span>
                  )}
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
