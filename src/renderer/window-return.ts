import { useEffect } from "react";

/** Runs `onReturn` each time the student switches back to this window. */
export function useWindowReturn(onReturn: () => void) {
  useEffect(() => {
    window.addEventListener("focus", onReturn);
    return () => window.removeEventListener("focus", onReturn);
  }, [onReturn]);
}

// Like the Mac revision poller: returning checks TigerSync at most once every 10 seconds,
// and not while a check is still running.
const tigerSyncReturnInterval = 10_000;
let lastTigerSyncAt: number | undefined;
let tigerSyncRunning = false;
let tigerSyncWait: number | undefined;

export function syncTigerSyncOnReturn() {
  if (tigerSyncRunning) return;
  window.clearTimeout(tigerSyncWait);
  const elapsed = lastTigerSyncAt === undefined ? Infinity : Math.max(0, Date.now() - lastTigerSyncAt);
  const delay = Math.max(0, tigerSyncReturnInterval - elapsed);
  if (delay === 0) syncTigerSync();
  else tigerSyncWait = window.setTimeout(syncTigerSync, delay);
}

function syncTigerSync() {
  tigerSyncWait = undefined;
  if (tigerSyncRunning) return;
  tigerSyncRunning = true;
  lastTigerSyncAt = Date.now();
  void window.tigerDuck.requestTigerSync().catch(() => {}).finally(() => {
    tigerSyncRunning = false;
  });
}
