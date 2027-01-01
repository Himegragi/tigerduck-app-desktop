import { useCallback, useEffect, useRef, useState } from "react";
import type { MoodlePageResult } from "../../../shared/desktop-api";
import { useMoodleAutoRefresh } from "./useMoodleAutoRefresh";

/** The failures counted so far for `source`. */
function failuresOf(snapshot: { source: object; failures: number } | undefined, source: object) {
  return snapshot?.source === source ? snapshot.failures : 0;
}

/** Like Mac's `MoodleRefreshTimer`, what was read within the interval is not read again. */
export function isFresh(fetchedAt: number, interval = 300_000) {
  const age = Date.now() - fetchedAt;
  return age >= 0 && age < interval;
}

export function useMoodlePage<T>(read: (scheduled: boolean) => Promise<MoodlePageResult<T>>,
  initial: boolean, visible: boolean, interval = 300_000, everyOpening = false,
  saved?: () => Promise<Pick<MoodlePageResult<T>, "data" | "snapshotAt">>) {
  const savedCopy = useRef(saved);
  savedCopy.current = saved;
  // A copy updated less often than the interval Mac trusts one for is still fresh that long.
  const freshFor = Math.max(interval, 300_000);
  // `failures` counts the refreshes of `source` that ended in an error.
  // `fetchedAt` is when `data` was read from Moodle. `awaitingRead` marks data no read has answered for since
  // it was shown: a saved copy, or for a page read on every opening, what an earlier opening left.
  const [snapshot, setSnapshot] = useState<MoodlePageResult<T> &
    { source: typeof read; failures: number; fetchedAt?: number; awaitingRead?: boolean }>();
  const held = useRef(snapshot);
  held.current = snapshot;
  const currentRead = useRef(read);
  currentRead.current = read;
  // The source an update is running for, whoever asked for it.
  const [loading, setLoading] = useState<typeof read>();
  const pending = useRef<Promise<void> | undefined>(undefined);
  const last = useRef(0);
  const generation = useRef(0);
  const update = useCallback((opening: boolean, trigger?: AbortSignal | "return") => {
    const signal = trigger === "return" ? undefined : trigger;
    const current = generation.current;
    async function load() {
      let adopted: number | undefined;
      try {
        // Like Mac's `MoodleFeed`, a page first opened shows its saved copy at once, however old, and reads
        // over it only when that is out of date.
        if (opening) {
          const copy = await savedCopy.current?.().catch(() => undefined);
          if (current !== generation.current) return;
          if (copy?.data !== undefined) {
            const fetchedAt = Date.parse(copy.snapshotAt ?? "");
            setSnapshot({ source: read, data: copy.data, snapshotAt: copy.snapshotAt, failures: 0, fetchedAt,
              awaitingRead: true });
            if (!everyOpening && isFresh(fetchedAt, freshFor)) {
              adopted = fetchedAt;
              return;
            }
          }
        }
        const result = await read(!!trigger);
        if (current !== generation.current || signal?.aborted) return;
        setSnapshot(previous => ({ source: read, error: result.error, reason: result.reason, failure: result.failure,
          failures: failuresOf(previous, read) + (result.error ? 1 : 0),
          snapshotAt: result.data !== undefined ? result.snapshotAt : previous?.source === read ? previous.snapshotAt : undefined,
          // A failed update answers with the saved copy and the time it was saved.
          fetchedAt: !result.error ? Date.now() : result.data !== undefined && result.snapshotAt ? Date.parse(result.snapshotAt)
            : previous?.source === read ? previous.fetchedAt : undefined,
          awaitingRead: !!result.error && previous?.source === read && previous.awaitingRead,
          data: result.data !== undefined ? result.data : previous?.source === read ? previous.data : undefined }));
      } catch {
        if (current === generation.current && !signal?.aborted) {
          setSnapshot(previous => ({ ...previous, source: read, error: "unavailable", reason: undefined, failure: undefined,
            data: previous?.source === read ? previous.data : undefined,
            failures: failuresOf(previous, read) + 1 }));
        }
      } finally {
        if (current === generation.current) {
          if (!signal?.aborted) last.current = adopted ?? Date.now();
          pending.current = undefined;
          setLoading(undefined);
        }
      }
    }
    if (!pending.current) setLoading(() => read);
    return pending.current ??= load();
  }, [read, freshFor, everyOpening]);
  const refresh = useCallback((trigger?: AbortSignal | "return") => update(false, trigger), [update]);
  // Like Mac, nothing held, or a copy older than the page's interval, is read again on opening.
  const stale = useCallback(() => {
    const current = held.current;
    return !(current?.source === read && current.data !== undefined && isFresh(current.fetchedAt ?? NaN, interval));
  }, [read, interval]);
  useEffect(() => {
    if (initial && (everyOpening || stale())) void update(held.current?.source !== read);
    // A read dropped on leaving the page no longer counts as running.
    else if (initial) setLoading(undefined);
    return () => {
      generation.current++;
      pending.current = undefined;
      if (initial && everyOpening) setSnapshot(left => left && { ...left, awaitingRead: true });
    };
  }, [update, initial]);
  // Clearing the saved data takes what is shown from it too.
  useEffect(() => window.tigerDuck.onMoodleCacheCleared(() => {
    generation.current++;
    pending.current = undefined;
    held.current = undefined;
    last.current = 0;
    setLoading(undefined);
    setSnapshot(undefined);
    if (initial) void update(false);
  }), [update, initial]);
  useMoodleAutoRefresh(visible, interval, last, refresh);
  const result = snapshot?.source === read ? snapshot : undefined;
  /**
   * Changes what is held, and like Mac's `MoodleFeed.applyUserEdit` leaves a read still running to lose
   * to it. A change that returns what it was given is no change. Returns what is held after it.
   */
  function updateData(change: (data: T) => T) {
    const previous = held.current?.source === read ? held.current : undefined;
    const data = previous?.data === undefined ? undefined : change(previous.data);
    // Nothing held is nothing to change, so a read still running must land.
    if (data === undefined || data === previous!.data) return data;
    // A change answered after the page moved to another source leaves that source's read alone.
    if (currentRead.current === read) {
      generation.current++;
      pending.current = undefined;
      setLoading(undefined);
    }
    setSnapshot(current => current?.source === read && current.data !== undefined
      ? { ...current, data: change(current.data) } : current);
    return data;
  }
  // An acknowledgement can correct its own optimistic edit without cancelling a newer read.
  function reconcileData(edited: T, saved: T) {
    setSnapshot(current => current?.source === read && current.data === edited ? { ...current, data: saved } : current);
  }
  return { snapshotAt: result?.snapshotAt, data: result?.data, error: result?.error, reason: result?.reason, failure: result?.failure,
    awaitingRead: !!result?.awaitingRead, failures: result?.failures ?? 0, refreshing: loading === read, refresh, stale, updateData, reconcileData };
}
