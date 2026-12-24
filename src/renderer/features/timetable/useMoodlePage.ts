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
  // `fetchedAt` is when `data` was read from Moodle.
  const [snapshot, setSnapshot] = useState<MoodlePageResult<T> & { source: typeof read; failures: number; fetchedAt?: number }>();
  const held = useRef(snapshot);
  held.current = snapshot;
  // The source an update is running for, whoever asked for it.
  const [loading, setLoading] = useState<typeof read>();
  const pending = useRef<Promise<void> | undefined>(undefined);
  const last = useRef(0);
  const generation = useRef(0);
  const update = useCallback((opening: boolean, signal?: AbortSignal) => {
    const current = generation.current;
    async function load() {
      let adopted: number | undefined;
      try {
        // Like Mac's `MoodleFeed`, a page first opened shows a saved copy that is still fresh, and reads nothing.
        if (opening) {
          const copy = await savedCopy.current?.().catch(() => undefined);
          if (current !== generation.current) return;
          const fetchedAt = Date.parse(copy?.snapshotAt ?? "");
          if (copy?.data !== undefined && isFresh(fetchedAt, freshFor)) {
            setSnapshot({ source: read, data: copy.data, snapshotAt: copy.snapshotAt, failures: 0, fetchedAt });
            adopted = fetchedAt;
            return;
          }
        }
        const result = await read(!!signal);
        if (current !== generation.current || signal?.aborted) return;
        setSnapshot(previous => ({ source: read, error: result.error, reason: result.reason, failure: result.failure,
          failures: failuresOf(previous, read) + (result.error ? 1 : 0),
          snapshotAt: result.data !== undefined ? result.snapshotAt : previous?.source === read ? previous.snapshotAt : undefined,
          // A failed update answers with the saved copy and the time it was saved.
          fetchedAt: !result.error ? Date.now() : result.data !== undefined && result.snapshotAt ? Date.parse(result.snapshotAt)
            : previous?.source === read ? previous.fetchedAt : undefined,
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
  }, [read, freshFor]);
  const refresh = useCallback((signal?: AbortSignal) => update(false, signal), [update]);
  // Like Mac, nothing held, or a copy older than the page's interval, is read again on opening.
  const stale = useCallback(() => {
    const current = held.current;
    return !(current?.source === read && current.data !== undefined && isFresh(current.fetchedAt ?? NaN, interval));
  }, [read, interval]);
  useEffect(() => {
    // A failed update leaves a copy that is still fresh as it is, unless every opening reads.
    if (initial && (everyOpening || !held.current?.error || stale())) void update(held.current?.source !== read);
    // A read dropped on leaving the page no longer counts as running.
    else if (initial) setLoading(undefined);
    return () => { generation.current++; pending.current = undefined; };
  }, [update, initial]);
  useMoodleAutoRefresh(visible, interval, last, refresh);
  const result = snapshot?.source === read ? snapshot : undefined;
  function updateData(update: (data: T) => T) {
    generation.current++;
    pending.current = undefined;
    setLoading(undefined);
    setSnapshot(previous => previous?.source === read && previous.data !== undefined
      ? { ...previous, data: update(previous.data) } : previous);
  }
  return { snapshotAt: result?.snapshotAt, data: result?.data, error: result?.error, reason: result?.reason, failure: result?.failure,
    failures: result?.failures ?? 0, refreshing: loading === read, refresh, stale, updateData };
}
