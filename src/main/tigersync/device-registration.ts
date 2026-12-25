import type { BackendSession } from "../backend-session";
import type { SyncStatusSource } from "../sync-status";
import { checkSyncAccount, describeSyncError, TigerSyncNotSignedIn, type SyncAccount, type TigerSyncClient } from "./client";

/**
 * Registers this computer as a passive device, one that receives no pushes, so the student sees it
 * among their devices. Like Mac's `registerPassive`, once per launch and per sign-in to TigerDuck;
 * the backend keeps one device per client device ID. A failure only shows in the TigerSync status,
 * and the next sync pass tries again.
 */
export class DeviceRegistration {
  /** The TigerDuck sign-in last registered. */
  private registeredSignIn?: number;

  constructor(
    private readonly client: TigerSyncClient,
    private readonly backend: BackendSession,
    private readonly status: SyncStatusSource,
    private readonly locale: () => string,
  ) {}

  /** Whether the backend has the device for the sign-in in use. */
  get isRegistered() {
    return this.registeredSignIn === this.backend.signInCount;
  }

  /** Registers the device unless `isRegistered`, and returns whether it is now. */
  async ensure(account: SyncAccount, cloudSyncEnabled: boolean): Promise<boolean> {
    if (this.isRegistered) return true;
    const signIn = this.backend.signInCount;
    try {
      const device = await this.backend.deviceInfo();
      checkSyncAccount(account);
      await this.client.request(account, "/devices/register", {
        method: "POST",
        body: () => ({ ...device, locale: this.locale(), cloud_sync_enabled: cloudSyncEnabled }),
      });
      checkSyncAccount(account);
      this.registeredSignIn = signIn;
      this.status.registered();
      return true;
    } catch (error) {
      checkSyncAccount(account);
      const foundNoSession = error instanceof TigerSyncNotSignedIn;
      this.status.registrationFailed(foundNoSession ? undefined : `register: ${describeSyncError(error)}`, foundNoSession);
      return false;
    }
  }
}
