import { syncServices, type ServiceSyncStatus, type SyncError, type SyncService, type SyncStatus } from "../shared/sync-status";

/**
 * What a finished sync reports: success (optionally with the time the data was last fetched), a
 * failure, or nothing when the sync did not run to an outcome, for example because it was cancelled.
 */
export type SyncOutcome = { ok: true; lastSyncedAt?: string | null } | { error: SyncError; lastSyncedAt?: string | null } | null;

function initialService(): ServiceSyncStatus {
  return { state: "unknown", syncing: false, lastSyncedAt: null, error: null };
}

/**
 * The one source of sync status in the main process. Refreshes and TigerSync passes report into it
 * through `track`; every change goes to `onChange` so all windows can follow it.
 */
export class SyncStatusSource {
  private services = Object.fromEntries(syncServices.map((service) => [service, initialService()])) as
    Record<SyncService, ServiceSyncStatus>;
  // Whether the last refresh no server entry covers (the school calendar) found no network.
  private uncoveredOffline = false;
  // Each running sync, by token; a reset forgets them so their late outcomes are ignored.
  private running = new Map<symbol, SyncService | undefined>();

  constructor(private readonly onChange: (status: SyncStatus) => void) {}

  current(): SyncStatus {
    return {
      syncing: this.running.size > 0,
      offline: this.uncoveredOffline || syncServices.some((service) => this.services[service].error === "offline"),
      services: Object.fromEntries(syncServices.map((service) => [service, {
        ...this.services[service],
        syncing: [...this.running.values()].includes(service),
      }])) as Record<SyncService, ServiceSyncStatus>,
    };
  }

  /**
   * Marks `service` (or an uncovered refresh, when undefined) as syncing while `operation` runs, then
   * records what `outcome` makes of its result. A rejected operation counts as a failure.
   */
  async track<T>(service: SyncService | undefined, operation: () => Promise<T>, outcome: (result: T) => SyncOutcome) {
    const token = Symbol(service);
    this.running.set(token, service);
    this.notify();
    let reported: SyncOutcome = { error: "failed" };
    try {
      const result = await operation();
      reported = outcome(result);
      return result;
    } finally {
      if (this.running.delete(token)) {
        if (reported) this.record(service, reported);
        this.notify();
      }
    }
  }

  /** Forgets every status, as on sign-out: the next account starts from unknown. */
  reset() {
    this.services = Object.fromEntries(syncServices.map((service) => [service, initialService()])) as
      Record<SyncService, ServiceSyncStatus>;
    this.uncoveredOffline = false;
    this.running.clear();
    this.notify();
  }

  private record(service: SyncService | undefined, outcome: NonNullable<SyncOutcome>) {
    if (!service) {
      this.uncoveredOffline = "error" in outcome && outcome.error === "offline";
      return;
    }
    const failed = "error" in outcome;
    // Without a reported time, a success syncs now and a failure keeps the last successful time.
    const lastSyncedAt = outcome.lastSyncedAt !== undefined ? outcome.lastSyncedAt
      : failed ? this.services[service].lastSyncedAt : new Date().toISOString();
    this.services[service] = {
      state: failed ? "failed" : "ok", syncing: false, lastSyncedAt, error: failed ? outcome.error : null,
    };
  }

  private notify() {
    this.onChange(this.current());
  }
}
