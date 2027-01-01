import type { BackendEndpointSaveResult } from "../shared/backend-endpoint";
import type { BackendEndpoint } from "./backend-endpoint";
import type { SignOutCheck } from "./sign-out-check";

interface PendingChange {
  /** The checked base to store, or null for the default. */
  base: string | null;
  rewritten: boolean;
}

/**
 * Mac's DebugEndpointViewModel and EndpointChangeSignOut. Moving to another backend asks first, then
 * signs the account out, and only then stores the new endpoint: the sign-out revokes the session on
 * the backend that issued it, and nothing signed in is ever sent to the new one. Another spelling
 * of the backend in use is stored at once, with no question and no sign-out.
 */
export class BackendEndpointChange {
  private pending: PendingChange | undefined;
  private queue = Promise.resolve();

  constructor(
    private readonly endpoint: BackendEndpoint,
    private readonly check: SignOutCheck,
    private readonly account: {
      /** Whether a school or TigerDuck sign-in would end (Mac's endsSchoolAccount). */
      isSignedIn(): Promise<boolean>;
      /** The app's one sign-out; it rejects when the account's data could not all be cleared. */
      signOut(): Promise<void>;
    },
  ) {}

  save(value: string): Promise<BackendEndpointSaveResult> {
    return this.enqueue(async () => {
      const checked = await this.endpoint.check(value);
      if (!checked.ok) return checked;
      return this.propose({ base: checked.url, rewritten: checked.rewritten });
    });
  }

  reset(): Promise<BackendEndpointSaveResult> {
    return this.enqueue(() => this.propose({ base: null, rewritten: false }));
  }

  /** Applies the change the student was last asked about. */
  confirm(): Promise<BackendEndpointSaveResult> {
    return this.enqueue(async () => {
      const change = this.pending;
      this.pending = undefined;
      if (!change) throw new Error("No endpoint change to confirm");
      if (await this.account.isSignedIn()) {
        try {
          await this.account.signOut();
        } catch {
          // The account is not fully signed out, so its session must not meet the new backend.
          return { ok: false, error: "save-failed" };
        }
      }
      return this.apply(change);
    });
  }

  private async propose(change: PendingChange): Promise<BackendEndpointSaveResult> {
    this.pending = undefined;
    if (this.endpoint.isInUse(change.base)) return this.apply(change);
    const notes = await this.account.isSignedIn() ? await this.check.endpointChangeNotes() : [];
    this.pending = change;
    return { ok: "confirm", notes };
  }

  private async apply({ base, rewritten }: PendingChange): Promise<BackendEndpointSaveResult> {
    if (!await this.endpoint.store(base)) return { ok: false, error: "save-failed" };
    const outcome = base === null ? "reset" : rewritten ? "saved-rewritten" : "saved";
    return { ok: true, endpoint: this.endpoint.state(), outcome };
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => {}, () => {});
    return result;
  }
}
