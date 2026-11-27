import { syncServices, type SyncService, type SyncServiceStatus } from "../shared/sync-status";

interface DeviceRegistration {
  registered: boolean;
  error?: string;
  /** The last registration found no TigerDuck session (Mac's `lastAttemptFoundNoSession`). */
  foundNoSession: boolean;
}

function unknownServices() {
  return Object.fromEntries(syncServices.map((service) => [service, { state: "unknown" }])) as
    Record<SyncService, SyncServiceStatus>;
}

/**
 * What the app last learnt from each sync, in memory for this launch. Syncs report into it; status
 * views read it and hear about every change. Like Mac's ServerStatusTracker and push registration
 * status, it starts empty and forgets everything at sign-in and sign-out.
 */
export class SyncStatusSource {
  private services = unknownServices();
  private registration: DeviceRegistration = { registered: false, foundNoSession: false };
  private readonly listeners = new Set<() => void>();

  current() {
    return { services: this.services, registration: this.registration };
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  succeeded(service: SyncService) {
    this.update(service, { state: "ok", lastSyncedAt: new Date().toISOString() });
  }

  failed(service: SyncService, error: string) {
    this.update(service, { state: "failed", lastSyncedAt: this.services[service].lastSyncedAt, error });
  }

  registered() {
    this.setRegistration({ registered: true, foundNoSession: false });
  }

  registrationFailed(error: string | undefined, foundNoSession: boolean) {
    this.setRegistration({ registered: this.registration.registered, error, foundNoSession });
  }

  reset() {
    this.services = unknownServices();
    this.setRegistration({ registered: false, foundNoSession: false });
  }

  private update(service: SyncService, status: SyncServiceStatus) {
    this.services = { ...this.services, [service]: status };
    this.notify();
  }

  private setRegistration(registration: DeviceRegistration) {
    this.registration = registration;
    this.notify();
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }
}
