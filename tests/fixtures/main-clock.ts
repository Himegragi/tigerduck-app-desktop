import type { ElectronApplication } from "@playwright/test";

// A hand-moved clock for the main process, which `page.clock` cannot reach. `Date.now` stands
// still until a test advances it, and timers of one second or more fire only when it reaches
// them. Shorter timers stay real, and so do undici's for a connection: moving the clock during a
// request could end the idle wait of the connection it had just taken, which undici asserts against.

interface MainClock {
  advance(milliseconds: number): void;
  sleep(milliseconds: number): void;
  /** How long until each held timer fires. */
  waiting(): number[];
}

/** Runs in the main process before the app's own code. `startsAt` is the clock's first reading. */
export function mainClockScript(startsAt: number) {
  return `{
    let now = ${startsAt};
    const timers = new Set();
    const setRealTimeout = globalThis.setTimeout;
    const clearRealTimeout = globalThis.clearTimeout;
    Date.now = () => now;
    globalThis.setTimeout = (callback, delay = 0, ...args) => {
      if (delay < 1000 || callback.name === "onParserTimeout") return setRealTimeout(callback, delay, ...args);
      const timer = { due: now + delay, run: () => callback(...args) };
      timer.ref = timer.unref = () => timer;
      timers.add(timer);
      return timer;
    };
    globalThis.clearTimeout = (timer) => {
      if (!timers.delete(timer)) clearRealTimeout(timer);
    };
    globalThis.TIGERDUCK_TEST_CLOCK = {
      advance(milliseconds) {
        now += milliseconds;
        for (const timer of [...timers].sort((a, b) => a.due - b.due)) {
          if (timer.due <= now && timers.delete(timer)) timer.run();
        }
      },
      sleep(milliseconds) {
        now += milliseconds;
        for (const timer of timers) timer.due += milliseconds;
      },
      waiting: () => [...timers].map((timer) => timer.due - now),
    };
  }`;
}

export function advanceMainClock(desktop: ElectronApplication, milliseconds: number) {
  return desktop.evaluate((_electron, by) => {
    (Reflect.get(globalThis, "TIGERDUCK_TEST_CLOCK") as MainClock).advance(by);
  }, milliseconds);
}

/** Time passes with no held timer making progress, as in the moment before a due timer runs. */
export function passTimeBeforeTimers(desktop: ElectronApplication, milliseconds: number) {
  return desktop.evaluate((_electron, by) => {
    (Reflect.get(globalThis, "TIGERDUCK_TEST_CLOCK") as MainClock).sleep(by);
  }, milliseconds);
}

/** The computer sleeps: time passes, held timers make no progress, and then it wakes. */
export function sleepAndResume(desktop: ElectronApplication, milliseconds: number) {
  return desktop.evaluate(({ powerMonitor }, by) => {
    (Reflect.get(globalThis, "TIGERDUCK_TEST_CLOCK") as MainClock).sleep(by);
    powerMonitor.emit("resume");
  }, milliseconds);
}

export function mainClockWaits(desktop: ElectronApplication) {
  return desktop.evaluate(() => (Reflect.get(globalThis, "TIGERDUCK_TEST_CLOCK") as MainClock).waiting());
}
