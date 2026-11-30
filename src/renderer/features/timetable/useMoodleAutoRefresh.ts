import { useEffect, type RefObject } from "react";

export function useMoodleAutoRefresh(
  active: boolean, interval: number, lastAttempt: RefObject<number>,
  refresh: (signal: AbortSignal) => Promise<void>,
) {
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: number;
    let running = false;
    let focused = document.hasFocus();

    async function update() {
      running = true;
      try {
        await refresh(controller.signal);
      } finally {
        running = false;
        if (!controller.signal.aborted) {
          lastAttempt.current = Date.now();
          schedule();
        }
      }
    }
    function schedule() {
      window.clearTimeout(timer);
      if (controller.signal.aborted || running || !focused || document.hidden) return;
      const age = Date.now() - lastAttempt.current;
      if (age < 0 || age >= interval) void update();
      else timer = window.setTimeout(schedule, interval - age);
    }
    function focus() { focused = true; schedule(); }
    function blur() { focused = false; window.clearTimeout(timer); }
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active, interval, lastAttempt, refresh]);
}
