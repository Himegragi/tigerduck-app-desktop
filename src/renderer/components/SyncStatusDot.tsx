import { CircleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { SyncService, SyncServiceState, SyncStatus } from "../../shared/sync-status";
import { useLocalization } from "../localization";
import { SyncStatusDetails, syncStatusText, type SyncStatusSource } from "./SyncStatusDetails";
import "./sync-status-dot.css";

const idleDelay = 1000;

/** SyncStatusText.summary: a network error or any failed server is a failure, else any success is OK. */
function summary(status: SyncStatus | undefined, services: readonly SyncService[], offline: boolean): SyncServiceState {
  if (!status) return "unknown";
  const states = services.map((service) => status.services[service].state);
  if (offline || states.includes("failed")) return "failed";
  return states.includes("ok") ? "ok" : "unknown";
}

/**
 * Whether the signed-in student has TigerSync on, read while `needed` and again on every status change,
 * since switching it in Settings asks TigerSync to sync. Unknown until read.
 */
function useTigerSyncEnabled(needed: boolean, status: SyncStatus | undefined) {
  const [enabled, setEnabled] = useState<boolean>();
  useEffect(() => {
    if (!needed) return;
    let active = true;
    void window.tigerDuck.getTigerSyncPreferences().then((preferences) => {
      if (active) setEnabled(preferences.cloud_sync_enabled);
    }, () => {});
    return () => { active = false; };
  }, [needed, status]);
  return enabled;
}

type SyncStatusDotProps = ({
  status: SyncStatus | undefined;
  /** The servers this page depends on, which decide the dot's colour. */
  services: readonly SyncService[];
  source?: never;
} | {
  status?: never;
  services?: never;
  /** A source whose loading state belongs to this page. */
  source: SyncStatusSource;
}) & {
  /** The time the "Last updated" row counts from. */
  lastSyncedAt: string | null | undefined;
  /** A page with its own refresh reports activity and network errors for its own servers. */
  scopeToServices?: boolean;
}

export function SyncStatusDot({ status, services = [], source, lastSyncedAt, scopeToServices = false }: SyncStatusDotProps) {
  const { messages } = useLocalization();
  const syncing = source?.syncing ?? (scopeToServices
    ? services.some((service) => status?.services[service].syncing)
    : status?.syncing ?? false);
  const offline = scopeToServices
    ? services.some((service) => status?.services[service].error === "offline")
    : status?.offline ?? false;
  const state = source?.state ?? summary(status, services, offline);
  const syncingText = source
    ? `${messages.sync_status_syncing}, ${syncStatusText(messages, state)}`
    : messages.sync_status_syncing;

  if (syncing) {
    return (
      <div className="sync-status-slot" role="status" aria-label={messages.sync_status_title} aria-description={syncingText}>
        <svg className="sync-status-ring" data-state={state} viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="5" pathLength="100" strokeDasharray="80 100" />
        </svg>
      </div>
    );
  }
  if (state === "failed") {
    return <SyncFailureButton status={status} services={services} source={source} lastSyncedAt={lastSyncedAt} offline={offline} />;
  }
  // Keep the same toolbar spacing and baseline without exposing an idle control.
  return <div className="sync-status-slot sync-status-idle" aria-hidden="true" />;
}

function SyncFailureButton({ status, services, source, lastSyncedAt, offline }: {
  status: SyncStatus | undefined;
  services: readonly SyncService[];
  source: SyncStatusSource | undefined;
  lastSyncedAt: string | null | undefined;
  offline: boolean;
}) {
  const { messages } = useLocalization();
  const popover = useId();
  const [open, setOpen] = useState(false);
  const [dimmed, setDimmed] = useState(false);
  const tigerSyncEnabled = useTigerSyncEnabled(open && services.includes("tigerSync"), status);

  useEffect(() => {
    setDimmed(false);
    if (open) return;
    const timer = window.setTimeout(() => setDimmed(true), idleDelay);
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="sync-status-slot sync-status-dot"
        popoverTarget={popover}
        aria-label={messages.sync_status_title}
        aria-description={messages.sync_status_failed}
        title={messages.sync_status_title}
        data-dimmed={dimmed}
      >
        <CircleAlert className="sync-status-mark" size={10} aria-hidden="true" />
      </button>
      <SyncStatusDetails id={popover} status={status} services={services} source={source} lastSyncedAt={lastSyncedAt}
        offline={offline} tigerSyncEnabled={tigerSyncEnabled} onOpenChange={setOpen} />
    </>
  );
}
