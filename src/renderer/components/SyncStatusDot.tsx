import { useEffect, useId, useState } from "react";
import type { Messages } from "../../shared/localization.mjs";
import type { SyncService, SyncStatus } from "../../shared/sync-status";
import { useLocalization } from "../localization";
import "./sync-status-dot.css";

// The Mac app's SyncStatusDot: a ring while syncing, a coloured dot otherwise, fading to half
// opacity a second after it settles. Clicking it shows the details.

const idleDelay = 1000;

type Summary = "ok" | "failed" | "unknown";

/** SyncStatusText.summary: a network error or any failed server is a failure, else any success is OK. */
function summary(status: SyncStatus | undefined, services: readonly SyncService[]): Summary {
  if (!status) return "unknown";
  const states = services.map((service) => status.services[service].state);
  if (status.offline || states.includes("failed")) return "failed";
  return states.includes("ok") ? "ok" : "unknown";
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

interface SyncStatusDotProps {
  status: SyncStatus | undefined;
  /** The servers this page depends on, which decide the dot's colour. */
  services: readonly SyncService[];
  /** The time the "Last updated" row counts from. */
  lastSyncedAt: string | null | undefined;
}

export function SyncStatusDot({ status, services, lastSyncedAt }: SyncStatusDotProps) {
  const { messages, locale } = useLocalization();
  const popover = useId();
  const [open, setOpen] = useState(false);
  const [dimmed, setDimmed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const syncing = status?.syncing ?? false;
  const state = summary(status, services);

  // Restarts on every change the Mac dot restarts on; it never dims while syncing or open.
  useEffect(() => {
    setDimmed(false);
    if (open || syncing) return;
    const timer = window.setTimeout(() => setDimmed(true), idleDelay);
    return () => window.clearTimeout(timer);
  }, [open, syncing, state]);

  // The Mac popover re-renders its age text every 30 seconds.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const text = syncing ? messages.sync_status_syncing : {
    ok: messages.sync_status_ok,
    failed: messages.sync_status_failed,
    unknown: messages.bulletin_push_status_unknown,
  }[state];

  return (
    <>
      <button
        type="button"
        className="sync-status-dot"
        popoverTarget={popover}
        aria-label={messages.sync_status_title}
        aria-description={text}
        title={messages.sync_status_title}
        data-dimmed={dimmed}
      >
        {syncing
          ? <svg className="sync-status-ring" data-state={state} viewBox="0 0 12 12" aria-hidden="true">
            <circle cx="6" cy="6" r="5" pathLength="100" strokeDasharray="80 100" />
          </svg>
          : <span className="sync-status-mark" data-state={state} aria-hidden="true" />}
      </button>
      <div
        id={popover}
        popover="auto"
        className="sync-status-details"
        onToggle={(event) => {
          setOpen(event.newState === "open");
          setNow(Date.now());
        }}
      >
        {syncing && <p>{messages.sync_status_syncing}</p>}
        <dl>
          <dt>{messages.sync_status_last_updated}</dt>
          <dd>{ageText(messages, locale, lastSyncedAt, now)}</dd>
        </dl>
        {status?.offline && <p className="sync-status-error">{messages.error_network_unavailable}</p>}
      </div>
    </>
  );
}
