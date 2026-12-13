import { ChartNoAxesColumn, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { scoreSemesterHeading, type ScoreHistoryData, type ScoreHistoryFailure, type ScoreHistorySnapshot, type ScoreRankingScope } from "../../../shared/score-history";
import { LoginRequired, type SchoolPageProps, SchoolSessionExpiredPrompt } from "../../components/LoginRequired";
import { RefreshButton } from "../../components/RefreshButton";
import { SyncStatusDot } from "../../components/SyncStatusDot";
import { desktopShortcut, formatMessage, useLocalization } from "../../localization";
import { useSyncStatus } from "../../sync-status";
import { GpaTrendCard } from "./GpaTrendCard";
import { scoreErrorText } from "./score-error-text";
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

interface ScoreReportState {
  snapshot?: ScoreHistorySnapshot;
  collapsedTerms: Set<string>;
}

function applyScoreSnapshot(previous: ScoreReportState, snapshot?: ScoreHistorySnapshot): ScoreReportState {
  const semesters = snapshot?.semesters;
  if (!semesters?.length) return { ...previous, snapshot };
  // Like the shared Swift view model, only seed the defaults when no terms are collapsed.
  const collapsed = previous.collapsedTerms.size
    ? semesters.filter(({ term }) => previous.collapsedTerms.has(term))
    : semesters.slice(1);
  return { snapshot, collapsedTerms: new Set(collapsed.map(({ term }) => term)) };
}

export function ScoreHistoryPage({ studentId, onLogin, toolbarHost, subtitleHost }: ScoreHistoryPageProps) {
  if (!studentId) return <LoginRequired messageKey="score_sign_in_required_message" onLogin={onLogin} />;
  return <ScoreHistory key={studentId} onLogin={onLogin} toolbarHost={toolbarHost} subtitleHost={subtitleHost} />;
}

function ScoreHistory({ onLogin, toolbarHost, subtitleHost }: Omit<ScoreHistoryPageProps, "studentId">) {
  const { messages } = useLocalization();
  const syncStatus = useSyncStatus();
  const [scope, setScope] = useState<ScoreRankingScope>("semester");
  const [{ snapshot, collapsedTerms }, setReport] = useState<ScoreReportState>(() => ({ collapsedTerms: new Set() }));
  const [error, setError] = useState<ScoreHistoryFailure>();
  const [request, setRequest] = useState<"open" | "refresh" | null>("open");
  const help = messages.desktop_score_ranking_scope_help;

  useEffect(() => {
    if (!request) return;
    let active = true;
    async function load() {
      if (request === "open") {
        const cached = await window.tigerDuck.getCachedScoreHistory().catch(() => undefined);
        if (!active) return;
        setReport(previous => applyScoreSnapshot(previous, cached));
      }
      const result = await (request === "refresh"
        ? window.tigerDuck.refreshScoreHistory()
        : window.tigerDuck.getScoreHistory()).catch(() => ({ error: "failed" } as const));
      if (!active) return;
      if ("error" in result) setError(result);
      else setReport(previous => applyScoreSnapshot(previous, result));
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
            canHurry={syncStatus?.retryWaiting}
            help={desktopShortcut(messages.desktop_score_refresh_help)}
            onRefresh={() => {
              if (request) {
                void window.tigerDuck.hurryTransientReads().catch(() => {});
                return;
              }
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
        collapsedTerms={collapsedTerms}
        onToggleTerm={(term) => setReport(previous => {
          const next = new Set(previous.collapsedTerms);
          if (!next.delete(term)) next.add(term);
          return { ...previous, collapsedTerms: next };
        })}
      />
    </>
  );
}

interface TermExpansionProps {
  collapsedTerms: ReadonlySet<string>;
  onToggleTerm: (term: string) => void;
}

function ScoreHistoryContent({ onLogin, scope, subtitleHost, snapshot, error, refreshing, collapsedTerms, onToggleTerm }:
  Pick<ScoreHistoryPageProps, "onLogin" | "subtitleHost"> & {
    scope: ScoreRankingScope;
    snapshot?: ScoreHistorySnapshot;
    error?: ScoreHistoryFailure;
    refreshing: boolean;
  } & TermExpansionProps
) {
  const { locale, messages } = useLocalization();

  const hasContent = snapshot && (snapshot.semesters.length > 0 || Boolean(snapshot.rankings?.length));
  return <>
    {snapshot && subtitleHost && createPortal(
      <p className="score-subtitle">{formatMessage(messages.desktop_score_cached_value,
        relativeUpdatedAt(snapshot.lastUpdatedAt, locale))}</p>, subtitleHost)}
    {error?.error === "session-expired" ? <SchoolSessionExpiredPrompt onLogin={onLogin} /> : error && (
      <p className="school-service-error score-error" role="alert">
        <FilledWarningTriangle />
        {scoreErrorText(messages, error.error, error.reason)}
      </p>
    )}
    {hasContent ? <ScoreSemesters data={snapshot} scope={scope} collapsedTerms={collapsedTerms} onToggleTerm={onToggleTerm} /> : refreshing ? (
      <div className="empty-state"><progress aria-label={messages.desktop_score_title} /></div>
    ) : <ScoreEmptyState />}
  </>;
}

/** Like SF Symbol `exclamationmark.triangle.fill`: a filled triangle with the exclamation mark cut out. */
function FilledWarningTriangle() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fillRule="evenodd" d={"M10.27 3.01a2 2 0 0 1 3.46 0l8.66 15A2 2 0 0 1 20.66 21H3.34a2 2 0 0 1-1.73-3Z" +
        "M12 7.5a1.25 1.25 0 0 1 1.25 1.25v4.5a1.25 1.25 0 0 1-2.5 0v-4.5A1.25 1.25 0 0 1 12 7.5Z" +
        "M12 15.5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3Z"} />
    </svg>
  );
}

function ScoreEmptyState() {
  const { messages } = useLocalization();
  return (
    <div className="empty-state">
      <ChartNoAxesColumn size={30} aria-hidden="true" />
      <h2>{messages.desktop_score_empty_title}</h2>
      <p>{desktopShortcut(messages.desktop_score_empty_hint)}</p>
    </div>
  );
}

function ScoreSemesters({ data, scope, collapsedTerms, onToggleTerm }:
  { data: ScoreHistoryData; scope: ScoreRankingScope } & TermExpansionProps
) {
  const { locale, messages } = useLocalization();
  const creditFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, roundingMode: "halfEven" });
  const { semesters } = data;
  const statsByTerm = scoreGpaStats(data, scope);
  return (
    <div className="score-history">
      {statsByTerm.size > 0 && <GpaTrendCard statsByTerm={statsByTerm} scope={scope} />}
      {semesters.map((semester, semesterIndex) => {
        const headingId = `score-semester-${semesterIndex}`;
        const tableId = `${headingId}-courses`;
        const { term, courses } = semester;
        const { gpa = null, classRank = null, isProvisional } = statsByTerm.get(term) ?? {};
        const heading = scoreSemesterHeading(semester, messages.desktop_score_term_value);
        const expanded = !collapsedTerms.has(term);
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
                onClick={() => onToggleTerm(term)}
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
                          {remark && <span className="score-course-remark">{remark}</span>}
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
