import { powerMonitor } from "electron";
import { accountCacheKey } from "../account-cache-key";
import { LocalCache } from "../local-cache";
import type { PasswordPostSnapshot } from "../transient-reads";
import { SchoolRequestError, SchoolResponseError } from "./school-http";

// Mac's HTMLParser.namesWrongPassword: the SSO's message for a wrong account or password.
const wrongPasswordMessages = ["帳號或密碼輸入錯誤", "username or password is incorrect"];
/** The app is not posting the saved password yet; `wrongPassword` is how the school last refused it. */
class SchoolSignInWaiting extends SchoolResponseError {
  constructor(readonly wrongPassword: boolean) {
    super("sign-in-failed");
  }
}

/** Whether a refusal says the password is wrong, not, say, that the account is held back. */
export function namesWrongPassword(error: SchoolRequestError) {
  if (error instanceof SchoolSignInWaiting) return error.wrongPassword;
  return !(error instanceof SchoolResponseError) ||
    wrongPasswordMessages.some((message) => error.reason?.toLowerCase().includes(message));
}

// Mac's StoredPasswordLockoutBackoff: the school locks an account after repeated wrong passwords, so
// after it refuses the saved one the app posts it again only after 10 seconds, 60 seconds, 5 minutes
// and then every 6 hours.
const quickRetries = [10_000, 60_000, 300_000];
const retryInterval = 6 * 3_600_000;
const waitAfter = (refusals: number) => quickRetries[refusals - 1] ?? retryInterval;

interface Refusals {
  owner: string;
  count: number;
  refusedAt: number;
  wrongPassword?: boolean;
}

function isRefusals(value: unknown): value is Refusals {
  if (typeof value !== "object" || value === null) return false;
  const { owner, count, refusedAt } = value as Partial<Refusals>;
  return typeof owner === "string" && Number.isSafeInteger(count) && count! > 0 && Number.isFinite(refusedAt);
}

/** When the next post is due: at once when the clock has since moved back past the refusal. */
function dueAt({ count, refusedAt }: Refusals) {
  return refusedAt > Date.now() ? Date.now() : refusedAt + waitAfter(count);
}

/** What one sign-in tells `StoredPasswordPosts` about its posts of the password. */
export interface PasswordPosting {
  readonly interactive: boolean;
  /** Throws the refused sign-in while the app is waiting. */
  checkWait(): void;
  /** Makes one post of the password: checks the wait, then runs `send`, which the school answers. */
  post<T>(send: () => Promise<T>): Promise<T>;
  /** The school took the password. Like Mac, the count starts over at once, except in a retry. */
  schoolAccepted(): Promise<void>;
}

/**
 * The one way the app posts the saved password by itself. Posts run one at a time, none while the
 * school's last refusal has the app waiting, and the refusals are counted per account on disk.
 * `retry` is called when a wait is over. A typed sign-in takes its turn here too, so that the
 * school never has two posts at once.
 */
export class StoredPasswordPosts {
  private readonly file: LocalCache<Refusals>;
  private refusals?: Promise<Refusals | undefined>;
  // The automatic sign-ins, waiting on each other.
  private queue: Promise<unknown> = Promise.resolve();
  // The one sign-in that may post a password now, and those waiting for it.
  private turns: Promise<unknown> = Promise.resolve();
  // Settles once the school has answered the last password post.
  private unanswered: Promise<unknown> = Promise.resolve();
  // Resolves at the next sign-out.
  private departure = Promise.withResolvers<void>();
  private timer?: NodeJS.Timeout;
  private timerDue = 0;
  private misses = 0;
  // A sign-out or a typed sign-in starts over: what posts already running report no longer counts.
  private generation = 0;
  private sentCount = 0;
  private postPending = false;

  constructor(path: string, private readonly retry: () => Promise<unknown>) {
    this.file = new LocalCache(path, isRefusals);
    // Timers can stand still while the computer sleeps. Like Mac's clock, count that time too.
    powerMonitor.on("resume", () => {
      if (this.timer) this.startTimer(Math.max(0, this.timerDue - Date.now()));
    });
  }

  /** Includes posts that finished during a read and posts whose sign-in is still outstanding. */
  snapshot(): PasswordPostSnapshot {
    return { count: this.sentCount, pending: this.postPending };
  }

  /**
   * Runs one automatic sign-in after those already waiting. A refusal after a post is counted, and
   * the count starts over once the school takes the password.
   */
  send<T>(studentId: string, signIn: (posting: PasswordPosting) => Promise<T>): Promise<T> {
    return this.enqueue(studentId, signIn, false);
  }

  /**
   * Runs the try made when a wait is over. Like Mac's, it keeps the count until all of the sign-in
   * has gone through, not just the school's part.
   */
  sendRetry<T>(studentId: string, signIn: (posting: PasswordPosting) => Promise<T>): Promise<T> {
    return this.enqueue(studentId, signIn, true);
  }

  /**
   * Runs `signIn` once no other sign-in is posting a password. An automatic one asks only when it
   * heads `queue`, so, like Mac's, a typed one waits for the sign-in under way but gets ahead of the
   * automatic ones still queued, which wait until it is done.
   */
  takeTurn<T>(signIn: () => Promise<T>): Promise<T> {
    const result = this.turns.then(signIn);
    // A signed-out student's sign-in posts nothing more, so once the school has answered its post,
    // the next student does not wait for the rest of it.
    const abandoned = this.departure.promise.then(() => this.unanswered);
    this.turns = Promise.race([result, abandoned]).catch(() => {});
    return result;
  }

  /** Call on sign-out, once nothing more can be posted for the sign-ins already running. */
  signedOut() {
    this.departure.resolve();
    this.departure = Promise.withResolvers();
  }

  /** For a password the student has just typed, which goes out whatever the saved one was refused for. */
  readonly typed: PasswordPosting = {
    interactive: true, checkWait() {}, post: (send) => this.answered(send), async schoolAccepted() {},
  };

  private answered<T>(send: () => Promise<T>) {
    const post = send();
    this.unanswered = post.catch(() => {});
    return post;
  }

  private enqueue<T>(
    studentId: string, signIn: (posting: PasswordPosting) => Promise<T>, isRetry: boolean,
  ) {
    // Only the sign-in at the head of the queue asks for a turn, so a typed one gets ahead of the rest.
    const result = this.queue.then(() => this.takeTurn(() => this.run(accountCacheKey(studentId), signIn, isRetry)));
    this.queue = result.catch(() => {});
    return result;
  }

  /** Whether the school's last counted refusal of this account's saved password called it wrong. */
  async isWrongPassword(studentId: string) {
    return (await this.read(accountCacheKey(studentId)))?.wrongPassword === true;
  }

  /** Forgets every refusal, as a sign-out or an accepted typed password does. */
  async forget(): Promise<void> {
    this.generation += 1;
    await this.clear();
  }

  private async clear() {
    this.refusals = Promise.resolve(undefined);
    this.stopTimer();
    // A record that cannot be deleted is written over with one that `isRefusals` turns down, so a
    // restart does not bring the old count back.
    await this.file.clear().catch(() => this.file.write({ owner: "", count: 0, refusedAt: 0 }));
  }

  private async run<T>(
    owner: string, signIn: (posting: PasswordPosting) => Promise<T>, isRetry: boolean,
  ) {
    const generation = this.generation;
    let refusals = await this.read(owner);
    let posted = false;
    const checkWait = () => {
      if (generation === this.generation && refusals && dueAt(refusals) > Date.now()) {
        this.schedule(refusals);
        throw new SchoolSignInWaiting(refusals.wrongPassword === true);
      }
    };
    const startOver = async () => {
      if (!posted || generation !== this.generation) return;
      refusals = undefined;
      // The school has taken the password, so a record that cannot be deleted does not fail the sign-in.
      await this.clear().catch(() => {});
    };
    try {
      const result = await signIn({
        interactive: false,
        checkWait,
        post: (send) => {
          checkWait();
          posted = true;
          this.sentCount++;
          this.postPending = true;
          return this.answered(send);
        },
        schoolAccepted: async () => {
          if (!isRetry) await startOver();
        },
      });
      await startOver();
      return result;
    } catch (error) {
      if (posted && generation === this.generation &&
          error instanceof SchoolRequestError && error.kind === "invalid-credentials") {
        const refusal = {
          owner, count: (refusals?.count ?? 0) + 1, refusedAt: Date.now(), wrongPassword: namesWrongPassword(error),
        };
        await this.record(refusal);
      }
      throw error;
    } finally {
      if (posted) this.postPending = false;
    }
  }

  private async idle() {
    let last;
    do {
      last = this.queue;
      await last;
    } while (last !== this.queue);
  }

  private async read(owner: string) {
    this.refusals ??= this.file.read().then((snapshot) => snapshot?.data);
    // A file that cannot be read holds the post back, and is read again next time.
    const refusals = await this.refusals.catch((error: unknown) => {
      this.refusals = undefined;
      throw error;
    });
    return refusals?.owner === owner ? refusals : undefined;
  }

  private async record(refusals: Refusals) {
    this.refusals = Promise.resolve(refusals);
    this.schedule(refusals);
    await this.file.write(refusals).catch(() => {
      // The count still holds until the app quits.
    });
  }

  private schedule(refusals: Refusals) {
    this.misses = 0;
    this.startTimer(dueAt(refusals) - Date.now());
  }

  private startTimer(wait: number) {
    this.stopTimer();
    this.timerDue = Date.now() + wait;
    this.timer = setTimeout(() => void this.retryNow(), wait);
    this.timer.unref();
  }

  private stopTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async retryNow() {
    this.timer = undefined;
    const before = await this.refusals;
    if (!before) return;
    if (dueAt(before) > Date.now()) return this.schedule(before);
    // Like Mac, post nothing if a sign-in already running settles the refusal first.
    await this.idle();
    if (await this.refusals !== before) return;
    await this.retry().catch(() => {});
    // Like Mac, a try that settled nothing, such as one that could not reach the school, waits as
    // long as another refusal would. A refusal or a success has already moved the record on.
    if (await this.refusals !== before) return;
    this.misses += 1;
    this.startTimer(waitAfter(before.count + this.misses));
  }
}
