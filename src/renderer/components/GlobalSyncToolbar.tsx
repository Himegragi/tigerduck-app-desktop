import type { SyncService } from "../../shared/sync-status";
import { refreshEverything } from "../global-refresh";
import { useSyncStatus } from "../sync-status";
import { RefreshButton } from "./RefreshButton";
import { SyncStatusDot } from "./SyncStatusDot";

/**
 * The Mac app's toolbar on most pages: the status dot for the page's servers, hidden while signed out,
 * and the global Refresh button, which can end a read's retry wait.
 */
export function GlobalSyncToolbar({ services, signedIn }: { services: readonly SyncService[]; signedIn: boolean }) {
  const status = useSyncStatus();
  return (
    <div className="sync-toolbar">
      {/* "Last updated" is the last complete Moodle fetch, the Mac app's schoolDataSyncedAt. */}
      {signedIn && <SyncStatusDot status={status} services={services} lastSyncedAt={status?.services.moodle.lastSyncedAt} />}
      <RefreshButton disabled={status?.syncing && !status.retryWaiting} onRefresh={() => void refreshEverything(signedIn)} />
    </div>
  );
}
