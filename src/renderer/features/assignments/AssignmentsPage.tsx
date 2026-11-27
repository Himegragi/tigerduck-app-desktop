import { useCallback, useEffect, useState } from "react";
import type { AssignmentPersonalMark, AssignmentPersonalMarks } from "../../../shared/assignment-personal-marks";
import type { Assignment, AssignmentError, AssignmentSnapshot } from "../../../shared/assignments";
import { courseOverrideKey, type CourseOverrides } from "../../../shared/course-overrides";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { NoNetworkNotice, SyncControls } from "../../components/SyncControls";
import { useLocalization } from "../../localization";
import { assignmentsDueOnReturn, refreshAssignments, useWindowReturn } from "../../window-return";
import { AssignmentDetail } from "./AssignmentDetail";
import { AssignmentPersonalMarkActions } from "./AssignmentPersonalMarkActions";
import "./assignments.css";

const errorMessages = {
  "session-expired": "error_session_expired",
  unavailable: "course_moodle_refresh_failed",
} satisfies Record<Exclude<AssignmentError, "unreachable">, TranslationKey>;

const filters = ["incomplete", "all", "ignored"] as const;
export type AssignmentFilter = typeof filters[number];
const emptyMessages = {
  incomplete: "home_assignments_none_incomplete",
  all: "home_assignments_none",
  ignored: "home_assignments_no_ignored",
} satisfies Record<AssignmentFilter, TranslationKey>;

interface AssignmentsPageProps extends SchoolPageProps {
  initialAssignmentId?: number;
  assignmentFilter: AssignmentFilter;
  onAssignmentFilterChange: (filter: AssignmentFilter) => void;
}

export function AssignmentsPage({ studentId, ...props }: AssignmentsPageProps) {
  return studentId
    ? <AssignmentList key={studentId} {...props} />
    : <LoginRequired messageKey="home_assignments_sign_in_required_message" onLogin={props.onLogin} />;
}

function statusLabel({ submission, dueAt, cutoffAt }: Assignment, now: number): TranslationKey | undefined {
  if (!submission) return undefined;
  if (submission.status === "submitted") {
    return dueAt !== null && submission.submittedAt !== null && submission.submittedAt > dueAt
      ? "assignment_status_submitted_late" : "assignment_status_submitted";
  }
  if (dueAt !== null && dueAt < now) {
    return cutoffAt !== null && cutoffAt < now ? "assignment_status_overdue_rejected" : "assignment_status_overdue";
  }
  return "assignment_detail_not_submitted";
}

function AssignmentList({
  onLogin, initialAssignmentId, assignmentFilter, onAssignmentFilterChange,
}: Omit<AssignmentsPageProps, "studentId">) {
  const { locale, messages } = useLocalization();
  const [snapshot, setSnapshot] = useState<AssignmentSnapshot>();
  const [error, setError] = useState<AssignmentError>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState(initialAssignmentId);
  const [selectedFilter, setFilter] = useState(initialAssignmentId === undefined ? assignmentFilter : "all");
  const [, setMinute] = useState(0);
  const [marks, setMarks] = useState<AssignmentPersonalMarks>();
  const [courseOverrides, setCourseOverrides] = useState<CourseOverrides>();
  const [overrideStatus, setOverrideStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [overrideLoadAttempt, setOverrideLoadAttempt] = useState(0);
  const [markLoadFailed, setMarkLoadFailed] = useState(false);
  const [markLoadAttempt, setMarkLoadAttempt] = useState(0);
  const focusAssignment = useCallback((row: HTMLLIElement | null) => row?.focus(), []);
  const refresh = useCallback(() => {
    setError(undefined);
    setLoading(true);
    setAttempt((current) => current + 1);
  }, []);
  useWindowReturn(useCallback(() => {
    if (assignmentsDueOnReturn()) refresh();
  }, [refresh]));

  useEffect(() => {
    const interval = window.setInterval(() => setMinute((minute) => minute + 1), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    let latest = 0;
    const load = () => {
      const read = ++latest;
      void window.tigerDuck.getAssignmentPersonalMarks().then((saved) => {
        if (active && read === latest) {
          setMarks(saved);
          setMarkLoadFailed(false);
        }
      }).catch(() => {
        if (active && read === latest) setMarkLoadFailed(true);
      });
    };
    const unsubscribe = window.tigerDuck.onAssignmentMarksSynced(load);
    load();
    return () => { active = false; unsubscribe(); };
  }, [markLoadAttempt]);

  useEffect(() => {
    let active = true;
    let latest = 0;
    const load = () => {
      const read = ++latest;
      setOverrideStatus("loading");
      void window.tigerDuck.getCourseOverrides().then((overrides) => {
        if (active && read === latest) {
          setCourseOverrides(overrides);
          setOverrideStatus("ready");
        }
      }, () => {
        if (active && read === latest) setOverrideStatus("failed");
      });
    };
    const unsubscribe = window.tigerDuck.onCoursesSynced(load);
    load();
    return () => { active = false; unsubscribe(); };
  }, [overrideLoadAttempt]);

  useEffect(() => {
    if (!snapshot || snapshot.semester !== undefined) return;
    let active = true;
    void window.tigerDuck.getAssignmentSemester().then((semester) => {
      if (active && semester !== undefined) {
        setSnapshot((previous) => previous === snapshot ? { ...snapshot, semester } : previous);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [snapshot]);

  async function saveMark(id: number, mark: AssignmentPersonalMark | null) {
    await window.tigerDuck.setAssignmentPersonalMark(id, mark);
  }

  useEffect(() => {
    let active = true;
    async function load() {
      if (attempt === 0) {
        const saved = await window.tigerDuck.getCachedAssignments().catch(() => undefined);
        if (!active) return;
        if (saved) setSnapshot(saved);
      }
      try {
        const result = await refreshAssignments();
        if (!active) return;
        if (result.snapshot) {
          const refreshed = result.snapshot;
          setSnapshot((previous) => "error" in result && result.error === "unreachable"
            ? previous ?? refreshed : refreshed);
        }
        if ("error" in result) setError(result.error);
      } catch {
        if (active) setError("unavailable");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt]);

  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei",
  });
  const now = Date.now();
  const semester = snapshot?.semester;
  // Cached assignments remain browsable while the first override read is pending.
  const loadingOverrides = courseOverrides === undefined && overrideStatus === "loading";
  const filter = loadingOverrides ? "all" : selectedFilter;
  const items = (snapshot?.items ?? []).map((item) => {
    const mark = marks?.[item.id];
    const ignoredByCourse = semester !== undefined &&
      courseOverrides?.[courseOverrideKey(semester, item.courseNo)]?.ignoreAssignments === true;
    const archived = ignoredByCourse || mark === "archived";
    const incomplete = !archived && mark !== "locally_completed" && item.submission?.status !== "submitted";
    return { item, mark, ignoredByCourse, archived, incomplete };
  });
  const count = new Intl.NumberFormat(locale).format(items.filter(({ incomplete }) => incomplete).length);
  const canShowResults = filter === "all" || courseOverrides !== undefined;
  const visible = (canShowResults ? items : []).filter(({ archived, incomplete }) =>
    filter === "all" || (filter === "ignored" ? archived : incomplete))
    .sort(({ item: a }, { item: b }) => {
      if (a.dueAt === null || b.dueAt === null) {
        if (a.dueAt === b.dueAt) return a.title.localeCompare(b.title, locale);
        return a.dueAt === null ? 1 : -1;
      }
      if (filter === "ignored") return b.dueAt - a.dueAt;
      if (filter === "all") {
        if (a.dueAt >= now && b.dueAt < now) return -1;
        if (b.dueAt >= now && a.dueAt < now) return 1;
        if (a.dueAt < now) return b.dueAt - a.dueAt;
      }
      return a.dueAt - b.dueAt;
    });

  return (
    <section className="assignments">
      <div className="assignments-toolbar">
        {snapshot && courseOverrides !== undefined &&
          <strong>{`${messages.course_detail_incomplete_assignments} (${count})`}</strong>}
        {error === "unreachable" && <NoNetworkNotice />}
        <SyncControls
          lastUpdatedAt={snapshot?.lastUpdatedAt ?? undefined}
          isRefreshing={loading}
          failed={error !== undefined}
          onRefresh={refresh}
        />
      </div>
      {error && error !== "unreachable" && (
        <p role="alert">
          {messages[errorMessages[error]]}
          {error === "session-expired" && (
            <>{" "}<button type="button" onClick={onLogin}>{messages.action_sign_in_again}</button></>
          )}
        </p>
      )}
      {snapshot && (
        <div className="assignment-filters" role="group" aria-label={messages.desktop_assignment_filter_label}>
          {filters.map((option) => (
            <button key={option} type="button" className="assignment-action"
              aria-pressed={filter === option} disabled={loadingOverrides && option !== "all"} onClick={() => {
                setFilter(option);
                onAssignmentFilterChange(option);
              }}>
              {messages[`assignment_filter_${option}`]}
            </button>
          ))}
        </div>
      )}
      {snapshot && canShowResults && visible.length === 0 && <p>{messages[emptyMessages[filter]]}</p>}
      {(markLoadFailed || overrideStatus === "failed") && (
        <p role="alert">
          {messages.bulletin_rules_load_failed}{" "}
          <button type="button" onClick={() => {
            if (markLoadFailed) {
              setMarkLoadFailed(false);
              setMarkLoadAttempt((current) => current + 1);
            }
            if (overrideStatus === "failed") {
              setOverrideStatus("loading");
              setOverrideLoadAttempt((current) => current + 1);
            }
          }}>{messages.action_retry}</button>
        </p>
      )}
      {visible.length > 0 && (
        <ul className="assignment-list">
          {visible.map(({ item, mark, ignoredByCourse, archived }) => {
            const status = statusLabel(item, now);
            const submitted = item.submission?.status === "submitted";
            const expanded = selectedId === item.id;
            const isDestination = item.id === initialAssignmentId;
            const titleId = `assignment-title-${item.id}`;
            return (
              <li
                key={item.id}
                tabIndex={isDestination ? -1 : undefined}
                ref={isDestination ? focusAssignment : undefined}
              >
                <div>
                  <button
                    id={titleId}
                    type="button"
                    className="assignment-title"
                    aria-expanded={expanded}
                    aria-controls={expanded ? `assignment-detail-${item.id}` : undefined}
                    onClick={() => setSelectedId(expanded ? undefined : item.id)}
                  >
                    {item.title}
                  </button>
                  <p className="assignments-meta">{item.courseName || item.courseNo}</p>
                </div>
                <div className="assignment-deadline">
                  {archived && !submitted && (
                    <div className="assignment-status">{messages.assignment_filter_ignored}</div>
                  )}
                  {status && (submitted || (courseOverrides !== undefined && !ignoredByCourse)) && (
                    <>
                      <div className="assignment-field-label">{messages.assignment_detail_submission}</div>
                      <span className="assignment-status">{messages[status]}</span>
                    </>
                  )}
                  {item.dueAt !== null && (
                    <div className="assignments-meta">
                      {messages.assignment_detail_due}{" "}
                      <time dateTime={new Date(item.dueAt).toISOString()}>{date.format(item.dueAt)}</time>
                    </div>
                  )}
                </div>
                {marks && overrideStatus === "ready" && semester !== undefined && !submitted && !ignoredByCourse && (
                  <AssignmentPersonalMarkActions
                    mark={mark}
                    titleId={titleId}
                    onChange={(mark) => saveMark(item.id, mark)}
                  />
                )}
                {expanded && <AssignmentDetail key={item.id} item={item} status={status} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
