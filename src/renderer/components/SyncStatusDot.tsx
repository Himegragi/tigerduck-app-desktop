import { useEffect, useId, useState } from "react";
import type { SyncService, SyncStatus } from "../../shared/sync-status";
import { useLocalization } from "../localization";
import { SyncStatusDetails } from "./SyncStatusDetails";
import "./sync-status-dot.css";

// The Mac app's SyncStatusDot: a ring while syncing, a coloured dot otherwise, fading to half
// opacity a second after it settles. Clicking it shows the details.

const idleDelay = 1000;

type Summary = "ok" | "failed" | "unknown";

/** SyncStatusText.summary: a network error or any failed server is a failure, else any success is OK. */
function summary(status: SyncStatus | undefined, services: readonly SyncService[], offline: boolean): Summary {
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

interface SyncStatusDotProps {
  status: SyncStatus | undefined;
  /** The servers this page depends on, which decide the dot's colour. */
  services: readonly SyncService[];
  /** The time the "Last updated" row counts from. */
  lastSyncedAt: string | null | undefined;
  /** A page with its own refresh reports activity and network errors for its own servers. */
  scopeToServices?: boolean;
}

export function SyncStatusDot({ status, services, lastSyncedAt, scopeToServices = false }: SyncStatusDotProps) {
  const { messages } = useLocalization();
  const popover = useId();
  const [open, setOpen] = useState(false);
  const [dimmed, setDimmed] = useState(false);
  const syncing = scopeToServices
    ? services.some((service) => status?.services[service].syncing)
    : status?.syncing ?? false;
  const offline = scopeToServices
    ? services.some((service) => status?.services[service].error === "offline")
    : status?.offline ?? false;
  const state = summary(status, services, offline);
  // Mac's minimal sync: with TigerSync off, a reachable TigerSync server reads Minimal, and so does
  // the dot when that is the only server the page depends on.
  const onlyTigerSync = services.every((service) => service === "tigerSync");
  const tigerSyncEnabled = useTigerSyncEnabled(open || onlyTigerSync, status);
  const minimal = onlyTigerSync && tigerSyncEnabled === false && state === "ok";

  // Restarts on every change the Mac dot restarts on; it never dims while syncing or open.
  useEffect(() => {
    setDimmed(false);
    if (open || syncing) return;
    const timer = window.setTimeout(() => setDimmed(true), idleDelay);
    return () => window.clearTimeout(timer);
  }, [open, syncing, state]);

  const text = syncing ? messages.sync_status_syncing : minimal ? messages.sync_status_minimal : {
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
      <SyncStatusDetails id={popover} status={status} services={services} lastSyncedAt={lastSyncedAt}
        syncing={syncing} offline={offline} tigerSyncEnabled={tigerSyncEnabled} onOpenChange={setOpen} />
    </>
  );
}
