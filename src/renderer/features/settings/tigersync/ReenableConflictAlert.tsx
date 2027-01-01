import { useEffect, useRef, useState } from "react";
import type { TigerSyncConflict } from "../../../../shared/tigersync";
import { SyncConflictAlert } from "../../../components/SyncConflictAlert";
import { formatMessage, useMessages } from "../../../localization";

/**
 * The TigerSync tab's alert for data that differs from the server after a sync category was switched
 * back on. Like the Mac app, only this tab asks; Home asks about marks changed on another device.
 */
export function ReenableConflictAlert() {
  const messages = useMessages();
  const [conflict, setConflict] = useState<TigerSyncConflict>();
  const answers = useRef(0);

  useEffect(() => {
    let active = true;
    const load = () => {
      const answered = answers.current;
      void window.tigerDuck.getTigerSyncConflict().then((value) => {
        if (active && answered === answers.current) setConflict(value);
      }, () => {});
    };
    const unsubscribeCourses = window.tigerDuck.onCoursesSynced(load);
    const unsubscribeMarks = window.tigerDuck.onAssignmentMarksSynced(load);
    load();
    return () => { active = false; unsubscribeCourses(); unsubscribeMarks(); };
  }, []);

  if (!conflict?.categories.length) return null;
  const { categories } = conflict;
  const lines = [
    categories.includes("sync_courses") && rosterConflictLine(conflict, messages),
    categories.includes("sync_course_colors") && messages.sync_conflict_reenable_colors_differ,
    categories.includes("sync_course_names") && messages.sync_conflict_reenable_names_differ,
    categories.includes("sync_assignments") && messages.sync_conflict_reenable_assignments_differ,
  ].filter((line) => typeof line === "string");

  return (
    <SyncConflictAlert message={[messages.sync_conflict_reenable_message, ...lines].join("\n")} onAnswer={(keepLocal) => {
      answers.current++;
      setConflict(undefined);
      void window.tigerDuck.resolveTigerSyncConflict(keepLocal).catch(() => {});
    }} />
  );
}

function rosterConflictLine(conflict: TigerSyncConflict, messages: ReturnType<typeof useMessages>) {
  const local = String(conflict.localOnlyCourses);
  const remote = String(conflict.serverOnlyCourses);
  if (!conflict.serverOnlyCourses) return formatMessage(messages.sync_conflict_reenable_courses_local_only, local);
  if (!conflict.localOnlyCourses) return formatMessage(messages.sync_conflict_reenable_courses_server_only, remote);
  return formatMessage(messages.sync_conflict_reenable_courses, local, remote);
}
