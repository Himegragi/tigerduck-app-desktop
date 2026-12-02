import { useId, useState, type PointerEvent } from "react";
import { formatMessage } from "../../components/SyncConflictAlert";
import { useLocalization } from "../../localization";
import type { ScoreHistoryData, ScoreRankingScope, ScoreSemesterRanking } from "../../../shared/score-history";

interface GpaTrendPoint {
  term: string;
  headingParts?: ScoreSemesterRanking["headingParts"];
  gpa: number;
  classRank: number | null;
  deptRank?: number | null;
}

export function publishedGpaPoints({ rankings, semesters }: ScoreHistoryData, scope: ScoreRankingScope): GpaTrendPoint[] {
  // Current reports carry chronological rankings, including terms with no course rows.
  const terms = rankings ?? semesters.toReversed();
  return terms.flatMap(ranking => {
    const stats = scope === "semester" ? ranking : ranking.cumulative;
    if (!stats || stats.gpa === null) return [];
    const { term, headingParts } = ranking;
    const { gpa, classRank, deptRank } = stats;
    return [{ term, headingParts, gpa, classRank, deptRank }];
  });
}

export function GpaTrendCard({ points }: { points: GpaTrendPoint[] }) {
  const { locale, messages } = useLocalization();
  const title = useId();
  const [selectedTerm, setSelectedTerm] = useState<string>();
  const gpaFormat = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const axisFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const values = points.map(point => point.gpa);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const bottom = Math.max(0, low - 0.3);
  const top = Math.max(high, Math.min(4.3, high + 0.3));
  const y = (gpa: number) => 100 * (1 - (gpa - bottom) / (top - bottom || 1));
  const plot = points.map((point, index) => ({
    ...point,
    x: points.length === 1 ? 50 : 100 * index / (points.length - 1),
    y: y(point.gpa),
  }));
  const picked = plot.find(point => point.term === selectedTerm);
  const selected = picked ?? plot[plot.length - 1];
  const ticks = [0, 1 / 3, 2 / 3, 1].map(fraction => bottom + (top - bottom) * fraction);
  const path = plot.map((point, index) => {
    if (index === 0) return `M ${point.x} ${point.y}`;
    const previous = plot[index - 1];
    const middle = (previous.x + point.x) / 2;
    return `C ${middle} ${previous.y} ${middle} ${point.y} ${point.x} ${point.y}`;
  }).join(" ");
  const parts = selected.headingParts;
  const shortTerm = parts
    ? `${parts.year}-${parts.season === "1" ? messages.score_semester_first_short
      : parts.season === "2" ? messages.score_semester_second_short : parts.season}`
    : selected.term;
  const selectNearest = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - left) / width));
    setSelectedTerm(plot[Math.round(fraction * (plot.length - 1))].term);
  };

  return (
    <section className="score-gpa-trend" aria-labelledby={title}>
      <h2 id={title}>{messages.score_gpa_trend_title}</h2>
      <div
        className="score-gpa-scroll"
        role="group"
        aria-label={messages.a11y_rankings_trend_chart}
      >
        <div className="score-gpa-chart" style={{ minWidth: `${44 + points.length * 42}px` }}>
          <div className="score-gpa-axis" aria-hidden="true">
            {ticks.map((tick, index) => (
              <span key={index} style={{ top: `${y(tick)}%` }}>{axisFormat.format(tick)}</span>
            ))}
          </div>
          <div className="score-gpa-plot" onPointerMove={selectNearest} onPointerDown={selectNearest}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {ticks.map((tick, index) => (
                <line key={index} x1="0" x2="100" y1={y(tick)} y2={y(tick)}
                  className="score-gpa-grid-line" vectorEffect="non-scaling-stroke" />
              ))}
              {plot.length > 1 && <path d={path} className="score-gpa-line" vectorEffect="non-scaling-stroke" />}
              <line x1={selected.x} x2={selected.x} y1="0" y2="100"
                className="score-gpa-selection-line" vectorEffect="non-scaling-stroke" />
            </svg>
            {plot.map(point => (
              <div className="score-gpa-column" key={point.term} style={{ left: `${point.x}%` }}>
                <button
                  type="button"
                  className="score-gpa-point"
                  style={{ top: `${point.y}%` }}
                  aria-label={formatMessage(messages.a11y_rankings_trend_point.replaceAll("$@", "$s"),
                    point.term, gpaFormat.format(point.gpa))}
                  aria-pressed={point.term === selected.term}
                  onClick={() => setSelectedTerm(point.term)}
                  onFocus={() => setSelectedTerm(point.term)}
                />
                <span aria-hidden="true">{point.term}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <dl className="score-gpa-summary">
        <div>
          <dt>{picked ? formatMessage(messages.score_gpa_term_label, shortTerm) : messages.score_gpa_latest}</dt>
          <dd>{gpaFormat.format(selected.gpa)}</dd>
        </div>
        <div>
          <dt>{messages.score_rank_class}</dt>
          <dd>{selected.classRank ?? "—"}</dd>
        </div>
        <div>
          <dt>{messages.score_ranking_dept_label}</dt>
          <dd>{selected.deptRank ?? "—"}</dd>
        </div>
      </dl>
    </section>
  );
}
