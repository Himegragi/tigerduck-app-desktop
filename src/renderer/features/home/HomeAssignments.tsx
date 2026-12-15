import { CheckCircle2, Inbox } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AssignmentPersonalMark, AssignmentPersonalMarks } from "../../../shared/assignment-personal-marks";
import { isAssignmentComplete, type Assignment, type AssignmentRefresh, type AssignmentSnapshot } from "../../../shared/assignments";
import { customCourseName, courseLanguage, courseOverrideKey, type CourseOverrides } from "../../../shared/course-overrides";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { ContextMenu, contextMenuPosition, type ContextMenuEntry, type ContextMenuPosition } from "../../components/ContextMenu";
import { useDeviceSettings } from "../../device-settings";
import { useGlobalRefresh } from "../../global-refresh";
import { useLocalization } from "../../localization";
import { assignmentsDueOnReturn, refreshAssignments, useWindowReturn } from "../../window-return";
import "./home-assignments.css";

const filters = ["incomplete", "all", "ignored"] as const;
type AssignmentFilter = typeof filters[number];

// Like the Mac app's shared list model: the filter lasts for this app session only.
let sessionFilter: AssignmentFilter = "incomplete";

const emptyStates = {
  incomplete: { key: "home_assignments_none_incomplete", Icon: CheckCircle2 },
  all: { key: "home_assignments_none", Icon: Inbox },
  ignored: { key: "home_assignments_no_ignored", Icon: Inbox },
} satisfies Record<AssignmentFilter, { key: TranslationKey; Icon: typeof Inbox }>;

type RowStatus =
  | "pending" | "graded" | "submitted" | "submittedLate" | "overdue" | "overdueRejected" | "archived" | "locallyCompleted";

// Badge wording and tint follow the Mac app's AssignmentStatus.
const badges: Record<RowStatus, { key?: TranslationKey; tint: string }> = {
  pending: { tint: "secondary" },
  graded: { key: "assignment_detail_graded_at", tint: "green" },
  submitted: { key: "assignment_status_submitted", tint: "green" },
  submittedLate: { key: "assignment_status_submitted_late", tint: "orange" },
  overdue: { key: "assignment_status_overdue", tint: "red" },
  overdueRejected: { key: "assignment_status_overdue_rejected", tint: "red" },
  archived: { key: "assignment_filter_ignored", tint: "secondary" },
  locallyCompleted: { key: "assignment_mark_complete", tint: "green" },
};

interface Row {
  item: Assignment;
  mark: AssignmentPersonalMark | undefined;
  ignoredByCourse: boolean;
  archived: boolean;
  locallyCompleted: boolean;
  complete: boolean;
}

function rowStatus({ item, archived, locallyCompleted, complete }: Row, now: number): RowStatus | undefined {
  if (!complete) {
    if (archived) return "archived";
    if (locallyCompleted) return "locallyCompleted";
  }
  const { submission, dueAt, cutoffAt } = item;
  // Without a formal Moodle status the row makes no claim about it.
  if (!submission) return undefined;
  if (submission.status === "graded") return "graded";
  if (submission.status === "submitted") {
    return dueAt !== null && submission.submittedAt !== null && submission.submittedAt > dueAt
      ? "submittedLate" : "submitted";
  }
  if (dueAt === null || dueAt >= now) return "pending";
  return cutoffAt !== null && cutoffAt < now ? "overdueRejected" : "overdue";
}

const taipeiParts = new Intl.DateTimeFormat("en-US", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23", timeZone: "Asia/Taipei",
});

function absoluteDue(dueAt: number) {
  const part = Object.fromEntries(taipeiParts.formatToParts(dueAt).map(({ type, value }) => [type, value]));
  const time = `${part.month}/${part.day} ${part.hour}:${part.minute}`;
  return part.second === "00" ? time : `${time}:${part.second}`;
}

// Mac's due label: past due dates, or all of them with "Show full due date" on, show the full
// time; later ones count down in hours up to three days and in days after that.
function dueLabel(dueAt: number | null, now: number, absolute: boolean, messages: Record<TranslationKey, string>) {
  if (dueAt === null) return "—";
  if (absolute || dueAt < now) return absoluteDue(dueAt);
  const interval = dueAt - now;
  const days = Math.ceil(interval / 86_400_000);
  const [key, count] = days > 3
    ? ["assignment_time_days_with_suffix", days] as const
    : ["assignment_time_hours_with_suffix", Math.ceil(interval / 3_600_000)] as const;
  return messages[key].replace("%1$d", String(count)).replace("%2$s", messages.assignment_time_suffix_later);
}

function byDueDate(direction: 1 | -1, locale: string) {
  return ({ item: a }: Row, { item: b }: Row) => {
    if (a.dueAt === null || b.dueAt === null) {
      if (a.dueAt === b.dueAt) return a.title.localeCompare(b.title, locale, { numeric: true });
      return a.dueAt === null ? 1 : -1;
    }
    return direction * (a.dueAt - b.dueAt);
  };
}

function visibleRows(rows: Row[], filter: AssignmentFilter, now: number, locale: string) {
  if (filter === "incomplete") {
    return rows.filter((row) => !row.complete && !row.archived && !row.locallyCompleted)
      .sort(byDueDate(1, locale));
  }
  if (filter === "ignored") return rows.filter((row) => row.archived).sort(byDueDate(-1, locale));
  // All: upcoming work first, soonest first, then past due work, latest first.
  const past = rows.filter(({ item }) => item.dueAt !== null && item.dueAt < now);
  return [
    ...rows.filter((row) => !past.includes(row)).sort(byDueDate(1, locale)),
    ...past.sort(byDueDate(-1, locale)),
  ];
}

export function HomeAssignments() {
  const { locale, messages } = useLocalization();
  const showAbsoluteTime = useDeviceSettings()?.showAbsoluteAssignmentTime ?? false;
  const [filter, setFilter] = useState(sessionFilter);
  const [snapshot, setSnapshot] = useState<AssignmentSnapshot>();
  // null once the lookup settles without a semester; course-wide ignores then cannot apply.
  const [semester, setSemester] = useState<string | null>();
  const [marks, setMarks] = useState<AssignmentPersonalMarks>();
  const [courseOverrides, setCourseOverrides] = useState<CourseOverrides>();
  const [readFailed, setReadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [, setMinute] = useState(0);
  // The refresh to show: the first load, a return to the window, or a global refresh's assignments.
  const [refresh, setRefresh] = useState<{ first?: true; assignments?: Promise<AssignmentRefresh> }>({ first: true });
  const [menu, setMenu] = useState<{ id: number; position: ContextMenuPosition }>();
  const [saveFailed, setSaveFailed] = useState(false);
  useWindowReturn(useCallback(() => {
    if (assignmentsDueOnReturn()) setRefresh({});
  }, []));
  useGlobalRefresh(useCallback(({ assignments }) => setRefresh({ assignments }), []));

  useEffect(() => {
    const interval = window.setInterval(() => setMinute((minute) => minute + 1), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (refresh.first) {
        const saved = await window.tigerDuck.getCachedAssignments().catch(() => undefined);
        if (active && saved) setSnapshot((previous) => previous ?? saved);
      }
      const result = await (refresh.assignments ?? refreshAssignments()).catch(() => undefined);
      if (!active || !result?.snapshot) return;
      const refreshed = result.snapshot;
      // Offline, the list already shown stays in place of whatever the failed refresh returned.
      setSnapshot((previous) => "error" in result && result.error === "unreachable" ? previous ?? refreshed : refreshed);
    })();
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!snapshot) return;
    if (snapshot.semester !== undefined) {
      setSemester(snapshot.semester);
      return;
    }
    let active = true;
    void window.tigerDuck.getAssignmentSemester().catch(() => undefined).then((current) => {
      if (active) setSemester(current ?? null);
    });
    return () => { active = false; };
  }, [snapshot]);

  // Personal marks and course overrides decide the filters, so a failed read shows Retry
  // instead of an unconfirmed list.
  useEffect(() => {
    let active = true;
    let latest = 0;
    const load = () => {
      const read = ++latest;
      void Promise.all([window.tigerDuck.getAssignmentPersonalMarks(), window.tigerDuck.getCourseOverrides()])
        .then(([savedMarks, overrides]) => {
          if (!active || read !== latest) return;
          setMarks(savedMarks);
          setCourseOverrides(overrides);
          setReadFailed(false);
        }, () => {
          if (active && read === latest) setReadFailed(true);
        });
    };
    const unsubscribeMarks = window.tigerDuck.onAssignmentMarksSynced(load);
    const unsubscribeCourses = window.tigerDuck.onCoursesSynced(load);
    load();
    return () => { active = false; unsubscribeMarks(); unsubscribeCourses(); };
  }, [readAttempt]);

  const now = Date.now();
  const ready = snapshot !== undefined && semester !== undefined && marks !== undefined &&
    courseOverrides !== undefined;
  const language = courseLanguage(locale);
  const rows: Row[] = ready ? snapshot.items.map((item) => {
    const override = semester === null ? undefined : courseOverrides[courseOverrideKey(semester, item.courseNo)];
    const ignoredByCourse = override?.ignoreAssignments === true;
    return {
      item,
      mark: marks[item.id],
      ignoredByCourse,
      archived: ignoredByCourse || marks[item.id] === "archived",
      locallyCompleted: marks[item.id] === "locally_completed",
      complete: isAssignmentComplete(item),
    };
  }) : [];
  const visible = visibleRows(rows, filter, now, locale);
  const { key: emptyKey, Icon: EmptyIcon } = emptyStates[filter];

  function courseLine({ courseNo, courseName }: Assignment) {
    const override = typeof semester === "string" ? courseOverrides?.[courseOverrideKey(semester, courseNo)] : undefined;
    const name = customCourseName(override, language) ?? courseName;
    return !courseNo || !name || name === courseNo ? name : `${name} • ${courseNo}`;
  }

  function saveMark(id: number, mark: AssignmentPersonalMark | null) {
    setSaveFailed(false);
    // Saving broadcasts the new marks, which reloads the list.
    window.tigerDuck.setAssignmentPersonalMark(id, mark).catch(() => setSaveFailed(true));
  }

  // The Mac app's context menu: Open in Moodle, then the personal marks that fit the row's status.
  // Completed work and courses whose assignments are all ignored offer no marks.
  function menuEntries({ item, mark, ignoredByCourse, complete }: Row): ContextMenuEntry[] {
    const marking: ContextMenuEntry[] = ignoredByCourse || complete ? [] : mark === "archived"
      ? [{ label: messages.assignment_ignore_undo, onSelect: () => saveMark(item.id, null) }]
      : mark === "locally_completed"
        ? [{ label: messages.assignment_mark_complete_undo, onSelect: () => saveMark(item.id, null) }]
        : [
          { label: messages.desktop_assignment_mark_complete, onSelect: () => saveMark(item.id, "locally_completed") },
          { label: messages.assignment_ignore, onSelect: () => saveMark(item.id, "archived") },
        ];
    return [
      {
        label: messages.desktop_action_open_in_moodle,
        onSelect: () => void window.tigerDuck.openAssignmentInMoodle(item.id).catch(() => {}),
      },
      ...(marking.length > 0 ? ["separator" as const, ...marking] : []),
    ];
  }
  const menuRow = menu && visible.find(({ item }) => item.id === menu.id);
  // A row that leaves the list closes its menu for good, rather than reopening it if the row comes back.
  const menuGone = menu !== undefined && menuRow === undefined;
  useEffect(() => {
    if (menuGone) setMenu(undefined);
  }, [menuGone]);

  return (
    <section className="home-assignments" aria-labelledby="home-assignments-title">
      <h2 id="home-assignments-title" className="home-section-title">
        {messages.desktop_home_section_upcoming_assignments}
      </h2>
      <div className="home-assignment-filters" role="group" aria-label={messages.desktop_assignment_filter_label}>
        {filters.map((option) => (
          <button key={option} type="button" aria-pressed={filter === option} onClick={() => {
            sessionFilter = option;
            setFilter(option);
          }}>
            {messages[`assignment_filter_${option}`]}
          </button>
        ))}
      </div>
      {readFailed && (
        <p role="alert">
          {messages.bulletin_rules_load_failed}{" "}
          <button type="button" onClick={() => setReadAttempt((attempt) => attempt + 1)}>
            {messages.action_retry}
          </button>
        </p>
      )}
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
      {ready && visible.length === 0 && (
        <p className="home-assignments-empty">
          <EmptyIcon size={20} aria-hidden="true" />
          {messages[emptyKey]}
        </p>
      )}
      {visible.length > 0 && (
        <ul className="home-assignment-list">
          {visible.map((row) => {
            const { item } = row;
            const status = rowStatus(row, now);
            const badge = status && badges[status];
            const urgent = status === "overdue" || status === "overdueRejected" ||
              status === "archived" || status === "locallyCompleted";
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className="home-assignment"
                  onClick={() => void window.tigerDuck.openAssignmentInMoodle(item.id).catch(() => {})}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ id: item.id, position: contextMenuPosition(event) });
                  }}
                >
                  <span className="home-assignment-dot" data-tint={badge?.tint ?? "secondary"} aria-hidden="true" />
                  <span className="home-assignment-text">
                    <span className="home-assignment-title">{item.title}</span>
                    <span className="home-assignment-course">{courseLine(item)}</span>
                  </span>
                  {badge?.key && (
                    <span className="home-assignment-badge" data-tint={badge.tint}>{messages[badge.key]}</span>
                  )}
                  <span className="home-assignment-due" data-urgent={urgent || undefined}>
                    {dueLabel(item.dueAt, now, showAbsoluteTime, messages)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {menu && menuRow && (
        <ContextMenu label={menuRow.item.title} position={menu.position} entries={menuEntries(menuRow)}
          onClose={() => setMenu(undefined)} />
      )}
    </section>
  );
}
