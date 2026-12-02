import { compareScoreTerms, type ScoreCourse, type ScoreHistoryData, type ScoreRankingScope, type ScoreRankingStats, type ScoreSemesterRanking } from "../../../shared/score-history";

interface ScoreGpaStats extends ScoreRankingStats {
  term: string;
  headingParts?: ScoreSemesterRanking["headingParts"];
  isProvisional: boolean;
}

export interface GpaTrendPoint extends ScoreGpaStats {
  gpa: number;
}

// tigerduck-app @dd6112a8, NTUSTGradePoints.swift:11-34.
const gradePoints = new Map([
  ["A+", 4.3], ["A", 4.0], ["A-", 3.7],
  ["B+", 3.3], ["B", 3.0], ["B-", 2.7],
  ["C+", 2.3], ["C", 2.0], ["C-", 1.7],
  ["D", 1.0], ["E", 0.0], ["X", 0.0],
]);
const percentageBands = [
  [90, 4.3], [85, 4.0], [80, 3.7], [77, 3.3], [73, 3.0],
  [70, 2.7], [67, 2.3], [63, 2.0], [60, 1.7], [50, 1.0],
];

function pointsForGrade(raw: string): number | undefined {
  const grade = raw.trim().replace(/[\uFF01-\uFF5E]/g, (character) =>
    String.fromCharCode(character.charCodeAt(0) - 0xfee0)).toUpperCase();
  const points = gradePoints.get(grade);
  if (points !== undefined) return points;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?$/.test(grade)) return undefined;
  const score = Number(grade);
  return percentageBands.find(([minimum]) => score >= minimum)?.[1] ?? 0;
}

function gradeTotals(courses: ScoreCourse[]) {
  let weighted = 0;
  let credits = 0;
  for (const { grade, remark, credits: credit } of courses) {
    // NTUSTScoreParser.swift:193 and NTUSTGradePoints.swift:37. Credit wrappers do not affect eligibility.
    if (credit === null || credit <= 0 ||
        grade.includes("二次退選") || remark.includes("二次退選") || remark.includes("抵免") ||
        grade.includes("成績未到") || grade === "通過" || grade === "不通過") continue;
    const points = pointsForGrade(grade);
    if (points === undefined) continue;
    weighted += points * credit;
    credits += credit;
  }
  return { weighted, credits };
}

export function scoreGpaStats({ rankings, semesters }: ScoreHistoryData, scope: ScoreRankingScope) {
  const groups = new Map(semesters.map((semester) => [semester.term.normalize(), semester]));
  const terms = new Map((rankings ?? []).map((ranking) => [ranking.term.normalize(), ranking]));
  for (const [key, { term, headingParts, gpa, classRank, deptRank, cumulative }] of groups) {
    const ranking = terms.get(key) ?? { gpa, classRank, deptRank, cumulative };
    terms.set(key, { ...ranking, term, headingParts });
  }

  const statsByTerm = new Map<string, ScoreGpaStats>();
  const points: GpaTrendPoint[] = [];
  let cumulativeWeighted = 0;
  let cumulativeCredits = 0;
  for (const ranking of [...terms.values()].sort((a, b) => compareScoreTerms(a.term, b.term))) {
    const { term, headingParts } = ranking;
    const courses = groups.get(term.normalize())?.courses ?? [];
    const { weighted, credits } = gradeTotals(courses);
    const semesterGpa = weighted / credits;
    cumulativeWeighted += weighted;
    cumulativeCredits += credits;

    // NTUSTScoreModels.swift:56-68. A missing semester GPA makes the pair provisional.
    const isProvisional = ranking.gpa === null && Number.isFinite(semesterGpa);
    const published = scope === "semester" ? ranking : ranking.cumulative;
    const calculatedGpa = scope === "semester" ? semesterGpa : cumulativeWeighted / cumulativeCredits;
    const gpa = isProvisional ? (Number.isFinite(calculatedGpa) ? calculatedGpa : null) : published?.gpa ?? null;
    const stats = {
      term,
      headingParts,
      isProvisional,
      gpa,
      classRank: isProvisional ? null : published?.classRank ?? null,
      deptRank: isProvisional ? null : published?.deptRank ?? null,
    };
    statsByTerm.set(term, stats);
    if ((ranking.gpa !== null || isProvisional) && gpa !== null && Number.isFinite(gpa)) {
      points.push({ ...stats, gpa });
    }
  }
  return { statsByTerm, points };
}
