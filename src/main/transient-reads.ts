const delays = [1000, 3000, 5000];

export interface PasswordPostSnapshot {
  count: number;
  pending: boolean;
}

export interface TransientReadOptions {
  signal: AbortSignal;
  isTransient: (error: unknown) => boolean;
  passwordPosts?: () => PasswordPostSnapshot;
}

export function isTransientHttpStatus(status: number) {
  return status >= 500 && status < 600;
}

/** Retries reads after a temporary failure. The caller owns the read, its status and its lifetime. */
export class TransientReads {
  private readonly waits = new Set<() => void>();

  constructor(private readonly waitingChanged: (waiting: boolean) => void) {}

  async run<T>(read: () => Promise<T> | T, { signal, isTransient, passwordPosts }: TransientReadOptions): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const before = passwordPosts?.();
      try {
        const answer = await read();
        signal.throwIfAborted();
        return answer;
      } catch (error) {
        signal.throwIfAborted();
        if (attempt >= delays.length || !isTransient(error) ||
            (before && (before.pending || passwordPosts?.().count !== before.count))) throw error;
        await this.wait(delays[attempt], signal);
      }
    }
  }

  /** A manual refresh ends existing waits and lets their owning reads continue. */
  hurry() {
    for (const finish of this.waits) finish();
  }

  private wait(delay: number, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        this.waits.delete(finish);
        if (this.waits.size === 0) this.waitingChanged(false);
        resolve();
      };
      const timer = setTimeout(finish, delay);
      signal.addEventListener("abort", finish, { once: true });
      this.waits.add(finish);
      if (this.waits.size === 1) this.waitingChanged(true);
    });
  }
}
