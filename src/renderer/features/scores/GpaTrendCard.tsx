import { useId, useState, type PointerEvent } from "react";
import { formatMessage, useLocalization } from "../../localization";
import type { ScoreGpaStats } from "./score-gpa";

type PlotPoint = { x: number; y: number };
type TrendColumn = ScoreGpaStats & { x: number; y: number | null };

function trendLines(columns: TrendColumn[]) {
  const lines: { points: PlotPoint[]; dashed: boolean }[] = [];
  let published: PlotPoint[] = [];
  for (let index = 0; index < columns.length; index++) {
    const current = columns[index];
    if (!current.isProvisional) {
      if (current.y !== null) published.push({ x: current.x, y: current.y });
      continue;
    }

    if (published.length > 1) lines.push({ points: published, dashed: false });
    published = [];
    const previous = columns[index - 1];
    if (previous && previous.y !== null && current.y !== null) {
      lines.push({ points: [{ x: previous.x, y: previous.y }, { x: current.x, y: current.y }], dashed: true });
    }
  }
  if (published.length > 1) lines.push({ points: published, dashed: false });
  return lines;
}

function monotonePath(points: PlotPoint[]) {
  const [start, end] = points;
  const move = `M ${start.x} ${start.y}`;
  if (points.length === 2) return `${move} L ${end.x} ${end.y}`;

  const slopes = points.slice(1).map((point, index) => {
    const previous = points[index];
    return (point.y - previous.y) / (point.x - previous.x);
  });
  const tangents = points.map((_, index) => {
    const left = slopes[index - 1];
    const right = slopes[index];
    if (left === undefined || right === undefined) return left ?? right;
    // The harmonic mean bounds the tangent by twice the smaller adjacent slope's magnitude.
    return left * right <= 0 ? 0 : 2 * left * right / (left + right);
  });
  const curves = points.slice(1).map((point, index) => {
    const previous = points[index];
    const offset = (point.x - previous.x) / 3;
    return `C ${previous.x + offset} ${previous.y + offset * tangents[index]} ` +
      `${point.x - offset} ${point.y - offset * tangents[index + 1]} ${point.x} ${point.y}`;
  });
  return [move, ...curves].join(" ");
}

export function GpaTrendCard({ statsByTerm }: { statsByTerm: ReadonlyMap<string, ScoreGpaStats> }) {
  const { locale, messages } = useLocalization();
  const title = useId();
  const [selectedTerm, setSelectedTerm] = useState<string>();
  const picked = selectedTerm === undefined ? undefined : statsByTerm.get(selectedTerm);
  if (selectedTerm !== undefined && !picked) setSelectedTerm(undefined);

  const gpaFormat = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const axisFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const terms = [...statsByTerm.values()];
  const values = terms.flatMap(({ gpa }) => gpa === null ? [] : [gpa]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const bottom = values.length ? Math.max(0, low - 0.3) : 0;
  const top = values.length ? Math.max(high, Math.min(4.3, high + 0.3)) : 4.3;
  const y = (gpa: number) => 100 * (1 - (gpa - bottom) / (top - bottom || 1));
  const columns = terms.map((point, index) => ({
    ...point,
    x: terms.length === 1 ? 50 : 100 * index / (terms.length - 1),
    y: point.gpa === null ? null : y(point.gpa),
  }));
  const selected = picked ?? terms.at(-1);
  const selectedPoint = columns.find(point => point.term === selected?.term && point.y !== null);
  const ticks = [0, 1 / 3, 2 / 3, 1].map(fraction => bottom + (top - bottom) * fraction);
  const provisionalSuffix = ` · ${messages.score_gpa_provisional}`;
  const parts = selected?.headingParts;
  const shortTerm = parts
    ? `${parts.year}-${parts.season === "1" ? messages.score_semester_first_short
      : parts.season === "2" ? messages.score_semester_second_short : parts.season}`
    : selected?.term ?? "";
  const selectNearest = (event: PointerEvent<HTMLDivElement>) => {
    if (!terms.length) return;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const fraction = width > 0 ? Math.min(1, Math.max(0, (event.clientX - left) / width)) : 0;
    setSelectedTerm(terms[Math.round(fraction * (terms.length - 1))].term);
  };

  return (
    <section className="score-gpa-trend" aria-labelledby={title}>
      <h2 id={title}>{messages.score_gpa_trend_title}</h2>
      <div
        className="score-gpa-scroll"
        role="group"
        aria-label={messages.a11y_rankings_trend_chart}
        aria-description={selectedPoint ? undefined : messages.a11y_rankings_trend_no_selection}
      >
        <div className="score-gpa-chart" style={{ minWidth: `${44 + terms.length * 42}px` }}>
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
              {trendLines(columns).map(({ points, dashed }) => (
                <path key={points[0].x} d={monotonePath(points)} className="score-gpa-line"
                  strokeDasharray={dashed ? "5 4" : undefined} vectorEffect="non-scaling-stroke" />
              ))}
              {selectedPoint && (
                <line x1={selectedPoint.x} x2={selectedPoint.x} y1="0" y2="100"
                  className="score-gpa-selection-line" vectorEffect="non-scaling-stroke" />
              )}
            </svg>
            {columns.map(point => (
              <div className="score-gpa-column" key={point.term} style={{ left: `${point.x}%` }}>
                <button
                  type="button"
                  className={point.y === null ? "score-gpa-missing"
                    : point.isProvisional ? "score-gpa-point score-gpa-point-provisional" : "score-gpa-point"}
                  style={point.y === null ? undefined : { top: `${point.y}%` }}
                  aria-label={formatMessage(messages.a11y_rankings_trend_point,
                    point.term, point.gpa === null ? "—" : gpaFormat.format(point.gpa)) +
                    (point.isProvisional ? provisionalSuffix : "")}
                  aria-pressed={point.term === selected?.term}
                  onClick={() => setSelectedTerm(point.term)}
                  onFocus={() => setSelectedTerm(point.term)}
                >
                  {point.y === null && point.term}
                </button>
                {point.y !== null && <span aria-hidden="true">{point.term}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
      <dl className="score-gpa-summary">
        <div>
          <dt>
            {picked ? formatMessage(messages.score_gpa_term_label, shortTerm) : messages.score_gpa_latest}
            {selected?.isProvisional && provisionalSuffix}
          </dt>
          <dd>{selected?.gpa == null ? "—" : gpaFormat.format(selected.gpa)}</dd>
        </div>
        <div>
          <dt>{messages.score_rank_class}</dt>
          <dd>{selected?.classRank ?? "—"}</dd>
        </div>
        <div>
          <dt>{messages.score_ranking_dept_label}</dt>
          <dd>{selected?.deptRank ?? "—"}</dd>
        </div>
      </dl>
    </section>
  );
}
