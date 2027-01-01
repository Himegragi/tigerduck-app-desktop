import type { BackendSignInError } from "../shared/desktop-api";
import { syncServices, type ServiceSyncStatus, type SyncError, type SyncService } from "../shared/sync-status";

/**
 * What a finished sync reports: success (optionally with the time the data was last fetched, null for
 * never), a failure, or nothing when the sync did not run to an outcome, for example because it was
 * cancelled.
 */
export type SyncOutcome = (
  { ok: true } | { error: SyncError; detail?: string }
) & { lastSyncedAt?: string | null } | null;

interface DeviceRegistration {
  registered: boolean;
  error?: string;
  /** The last registration found no TigerDuck session (Mac's `lastAttemptFoundNoSession`). */
  foundNoSession: boolean;
}

function initialServices() {
  return Object.fromEntries(syncServices.map((service) => [service, { state: "unknown", syncing: false }])) as
    Record<SyncService, ServiceSyncStatus>;
}

/**
 * The one source of sync status in the main process, in memory for this launch. Refreshes and
 * TigerSync passes report into it through `track`, TigerSync device registration through
 * `registered`/`registrationFailed`; status views read `current` and hear about every change. Like
 * Mac's ServerStatusTracker and push registration status, it starts empty and forgets everything at
 * sign-in and sign-out.
 */
export class SyncStatusSource {
  private services = initialServices();
  private backendError?: BackendSignInError;
  private retryWaiting = false;
  // Whether the last refresh no server entry covers (the school calendar) found no network.
  private uncoveredOffline = false;
  // Each running sync, by token; a reset forgets them so their late outcomes are ignored.
  private running = new Map<symbol, SyncService | undefined>();
  private registration: DeviceRegistration = { registered: false, foundNoSession: false };
  private readonly listeners = new Set<() => void>();

  current() {
    const running = [...this.running.values()];
    return {
      backendError: this.backendError,
      syncing: this.running.size > 0,
      retryWaiting: this.retryWaiting,
      offline: this.uncoveredOffline || syncServices.some((service) => this.services[service].error === "offline"),
      services: Object.fromEntries(syncServices.map((service) => [service, {
        ...this.services[service],
        syncing: running.includes(service),
      }])) as Record<SyncService, ServiceSyncStatus>,
      registration: this.registration,
    };
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setRetryWaiting(waiting: boolean) {
    this.retryWaiting = waiting;
    this.notify();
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

  registered() {
    this.setRegistration({ registered: true, foundNoSession: false });
  }

  setBackendError(error: BackendSignInError | undefined) {
    if (this.backendError === error) return;
    this.backendError = error;
    this.notify();
  }

  registrationFailed(error: string | undefined, foundNoSession: boolean) {
    this.setRegistration({ registered: this.registration.registered, error, foundNoSession });
  }

  /** Forgets every status, as on sign-in and sign-out: the next account starts from unknown. */
  reset() {
    this.services = initialServices();
    this.backendError = undefined;
    this.uncoveredOffline = false;
    this.running.clear();
    this.registration = { registered: false, foundNoSession: false };
    this.notify();
  }

  private record(service: SyncService | undefined, outcome: NonNullable<SyncOutcome>) {
    if (!service) {
      this.uncoveredOffline = "error" in outcome && outcome.error === "offline";
      return;
    }
    const previous = this.services[service];
    // Without a reported time, a success syncs now and a failure keeps the last successful time.
    const lastSyncedAt = outcome.lastSyncedAt !== undefined ? outcome.lastSyncedAt ?? undefined
      : "error" in outcome ? previous.lastSyncedAt : new Date().toISOString();
    this.services[service] = "error" in outcome
      ? { state: "failed", syncing: false, lastSyncedAt, error: outcome.error, detail: outcome.detail }
      : { state: "ok", syncing: false, lastSyncedAt };
  }

  private setRegistration(registration: DeviceRegistration) {
    this.registration = registration;
    this.notify();
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }
}
