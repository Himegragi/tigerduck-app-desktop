import { ChartNoAxesColumn, ClipboardList, Clock, Cloud, GraduationCap, RefreshCw, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { Messages } from "../../shared/localization.mjs";
import { scoreHistoryErrorMessages } from "../../shared/score-history";
import type { SyncService, SyncServiceState, SyncStatus } from "../../shared/sync-status";
import { useLocalization } from "../localization";
import "./sync-status-details.css";

// The Mac app's SyncStatusDetails: while syncing a "Syncing…" row, then a row per server the page
// depends on, one "Last updated" row and, when the network is unavailable, one red line.

const servers: Record<SyncService, { Icon: LucideIcon; name: (messages: Messages) => string }> = {
  moodle: { Icon: GraduationCap, name: (messages) => messages.calendar_source_moodle },
  courseSelection: { Icon: ClipboardList, name: (messages) => messages.feature_course_selection },
  scoreSystem: { Icon: ChartNoAxesColumn, name: (messages) => messages.sync_status_score_system },
  tigerSync: { Icon: Cloud, name: (messages) => messages.cloud_sync_title },
};

export function syncStatusText(messages: Messages, state: SyncServiceState) {
  return { ok: messages.sync_status_ok, failed: messages.sync_status_failed, unknown: messages.bulletin_push_status_unknown }[state];
}

function ageText(messages: Messages, locale: string, syncedAt: string | null | undefined, now: number) {
  if (!syncedAt) return messages.sync_status_never_updated;
  const seconds = Math.floor((now - Date.parse(syncedAt)) / 1000);
  if (seconds < 60) return messages.sync_status_just_now;
  const number = new Intl.NumberFormat(locale);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return messages.sync_status_minutes_ago_short.replace(/%(?:1\$)?d/, number.format(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return messages.sync_status_hours_ago_short.replace(/%(?:1\$)?d/, number.format(hours));
  return messages.sync_status_days_ago_short.replace(/%(?:1\$)?d/, number.format(Math.floor(hours / 24)));
}

export interface SyncStatusSource {
  name: string;
  Icon: LucideIcon;
  state: SyncServiceState;
  syncing: boolean;
}

interface SyncStatusDetailsProps {
  /** The popover's id, which the dot names as its target. */
  id: string;
  status: SyncStatus | undefined;
  /** The servers this page depends on, one row each, in this order. */
  services: readonly SyncService[];
  source?: SyncStatusSource;
  /** The time the "Last updated" row counts from. */
  lastSyncedAt: string | null | undefined;
  syncing: boolean;
  offline: boolean;
  /** Whether the student has TigerSync on; undefined until read. */
  tigerSyncEnabled: boolean | undefined;
  onOpenChange: (open: boolean) => void;
}

export function SyncStatusDetails({
  id, status, services, source, lastSyncedAt, syncing, offline, tigerSyncEnabled, onOpenChange,
}: SyncStatusDetailsProps) {
  const { messages, locale } = useLocalization();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const scoreError = services.includes("scoreSystem") ? status?.services.scoreSystem.error : undefined;

  // The Mac popover re-renders its age text every 30 seconds.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  function row(
    key: string, state: SyncServiceState | undefined, Icon: LucideIcon, name: string, text: string, lastAttemptAt?: string,
  ) {
    return (
      <div key={key} className="sync-status-row">
        <span className="sync-status-row-mark" data-state={state} aria-hidden="true" />
        <Icon className="sync-status-row-icon" aria-hidden="true" />
        <dt>{name}</dt>
        <dd>
          {text}
          {lastAttemptAt && <>{" "}<time dateTime={lastAttemptAt}>{ageText(messages, locale, lastAttemptAt, now)}</time></>}
        </dd>
      </div>
    );
  }

  return (
    <div
      id={id}
      popover="auto"
      role="group"
      aria-label={messages.sync_status_title}
      className="sync-status-details"
      onToggle={(event) => {
        const next = event.newState === "open";
        setOpen(next);
        setNow(Date.now());
        onOpenChange(next);
      }}
    >
      {syncing && (
        <p className="sync-status-row">
          <span className="sync-status-row-mark" aria-hidden="true" />
          <RefreshCw className="sync-status-row-icon" aria-hidden="true" />
          {messages.sync_status_syncing}
        </p>
      )}
      <dl>
        {source && row("source", source.state, source.Icon, source.name, syncStatusText(messages, source.state))}
        {services.map((service) => {
          const { Icon, name } = servers[service];
          const serviceStatus = status?.services[service];
          const state = serviceStatus?.state ?? "unknown";
          // Mac's minimal sync: TigerSync is off, yet the TigerDuck server answers.
          const minimal = service === "tigerSync" && tigerSyncEnabled === false && state === "ok";
          const attempt = service === "scoreSystem" && services.length > 1 ? serviceStatus?.lastAttemptAt : undefined;
          return row(service, state, Icon, name(messages),
            minimal ? messages.sync_status_minimal : syncStatusText(messages, state), attempt);
        })}
        {(!source || lastSyncedAt) &&
          row("last-updated", undefined, Clock, messages.sync_status_last_updated, ageText(messages, locale, lastSyncedAt, now))}
      </dl>
      {offline && <p className="sync-status-error">{messages.error_network_unavailable}</p>}
      {scoreError && scoreError !== "offline" && (
        <p className="sync-status-error">{messages[scoreHistoryErrorMessages[scoreError]]}</p>
      )}
    </div>
  );
}
