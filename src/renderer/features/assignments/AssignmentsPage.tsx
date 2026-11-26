import { useEffect, useState } from "react";
import type { Assignment, AssignmentError, AssignmentSnapshot } from "../../../shared/assignments";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
import { NoNetworkNotice, SyncControls } from "../../components/SyncControls";
import { useLocalization } from "../../localization";
import { AssignmentDetail } from "./AssignmentDetail";
import "./assignments.css";

const errorMessages = {
  "session-expired": "error_session_expired",
  unavailable: "course_moodle_refresh_failed",
} satisfies Record<Exclude<AssignmentError, "unreachable">, TranslationKey>;

type AssignmentPageProps = SchoolPageProps & { initialAssignmentId?: number };

export function AssignmentsPage({ studentId, onLogin, initialAssignmentId }: AssignmentPageProps) {
  return studentId
    ? <AssignmentList key={studentId} onLogin={onLogin} initialAssignmentId={initialAssignmentId} />
    : <LoginRequired messageKey="home_assignments_sign_in_required_message" onLogin={onLogin} />;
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

function AssignmentList({ onLogin, initialAssignmentId }: Omit<AssignmentPageProps, "studentId">) {
  const { locale, messages } = useLocalization();
  const [snapshot, setSnapshot] = useState<AssignmentSnapshot>();
  const [error, setError] = useState<AssignmentError>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState(initialAssignmentId);

  useEffect(() => {
    let active = true;
    async function load() {
      if (attempt === 0) {
        const saved = await window.tigerDuck.getCachedAssignments().catch(() => undefined);
        if (!active) return;
        if (saved) setSnapshot(saved);
      }
      try {
        const result = await window.tigerDuck.refreshAssignments();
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
  const items = [...(snapshot?.items ?? [])].sort((a, b) =>
    (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.id - b.id);
  const incomplete = items.filter(({ submission }) => submission?.status === "unsubmitted").length;
  const count = new Intl.NumberFormat(locale).format(incomplete);

  return (
    <section className="assignments">
      <div className="assignments-toolbar">
        {snapshot && <strong>{`${messages.course_detail_incomplete_assignments} (${count})`}</strong>}
        {error === "unreachable" && <NoNetworkNotice />}
        <SyncControls
          lastUpdatedAt={snapshot?.lastUpdatedAt ?? undefined}
          isRefreshing={loading}
          failed={error !== undefined}
          onRefresh={() => {
            setError(undefined);
            setLoading(true);
            setAttempt((current) => current + 1);
          }}
        />
      </div>
      {error && error !== "unreachable" && (
        <p role="alert">
          {messages[errorMessages[error]]}
          {error === "session-expired" && (
            <>{" "}<button type="button" onClick={onLogin}>{messages.action_sign_in}</button></>
          )}
        </p>
      )}
      {snapshot && items.length === 0 && <p>{messages.home_assignments_none}</p>}
      {items.length > 0 && (
        <ul className="assignment-list">
          {items.map((item) => {
            const status = statusLabel(item, now);
            const expanded = selectedId === item.id;
            return (
              <li key={item.id}>
                <div>
                  <button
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
                  {status && <span className="assignment-status">{messages[status]}</span>}
                  {item.dueAt !== null && (
                    <div className="assignments-meta">
                      {messages.assignment_detail_due}{" "}
                      <time dateTime={new Date(item.dueAt).toISOString()}>{date.format(item.dueAt)}</time>
                    </div>
                  )}
                </div>
                {expanded && <AssignmentDetail key={item.id} item={item} status={status} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
