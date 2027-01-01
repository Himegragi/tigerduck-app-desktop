import { useEffect, useState } from "react";
import type { SyncStatus } from "../shared/sync-status";

/** The main process's sync status, kept current; `undefined` until the first read arrives. */
export function useSyncStatus() {
  const [status, setStatus] = useState<SyncStatus>();
  useEffect(() => {
    let active = true;
    let changed = false;
    const unsubscribe = window.tigerDuck.onSyncStatusChanged((next) => {
      changed = true;
      setStatus(next);
    });
    // A change that lands first is newer than this read.
    void window.tigerDuck.getSyncStatus().then((current) => {
      if (active && !changed) setStatus(current);
    }, () => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return status;
}
