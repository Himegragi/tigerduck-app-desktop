import { useEffect, useRef, useState } from "react";
import type { AssignmentPersonalMark } from "../../../shared/assignment-personal-marks";
import type { AssignmentMarkConflictItem } from "../../../shared/tigersync";
import { SyncConflictAlert } from "../../components/SyncConflictAlert";
import { formatMessage, useMessages } from "../../localization";

/**
 * Home's alert for assignment marks another device changed while this device held a different
 * mark. Like the Mac app, only Home asks; the TigerSync tab asks about re-enabled sync instead.
 */
export function AssignmentMarkConflictAlert() {
  const messages = useMessages();
  const [items, setItems] = useState<AssignmentMarkConflictItem[]>();
  const answers = useRef(0);

  useEffect(() => {
    let active = true;
    const load = () => {
      const answered = answers.current;
      void window.tigerDuck.getAssignmentMarkConflict().then((value) => {
        if (active && answered === answers.current) setItems(value);
      }, () => {});
    };
    const unsubscribe = window.tigerDuck.onAssignmentMarksSynced(load);
    load();
    return () => { active = false; unsubscribe(); };
  }, []);

  if (!items?.length) return null;
  const status = (mark: AssignmentPersonalMark) => mark === "locally_completed"
    ? messages.sync_conflict_status_completed : messages.sync_conflict_status_ignored;
  const message = [messages.sync_conflict_message, ...items.map((item) =>
    `• ${formatMessage(messages.sync_conflict_item_header, messages.live_activity_status_assignment_short, item.title)}` +
    `\n  ${formatMessage(messages.sync_conflict_item_detail, status(item.local), status(item.server))}`,
  )].join("\n");

  return (
    <SyncConflictAlert message={message} onAnswer={(keepLocal) => {
      answers.current++;
      setItems(undefined);
      void window.tigerDuck.resolveAssignmentMarkConflict(keepLocal).catch(() => {});
    }} />
  );
}
