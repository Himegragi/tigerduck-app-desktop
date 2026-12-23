import { useCallback, useEffect, useRef, useState } from "react";
import type { MoodlePageResult } from "../../../shared/desktop-api";
import { useMoodleAutoRefresh } from "./useMoodleAutoRefresh";

/** The failures counted so far for `source`. */
function failuresOf(snapshot: { source: object; failures: number } | undefined, source: object) {
  return snapshot?.source === source ? snapshot.failures : 0;
}

export function useMoodlePage<T>(read: (scheduled: boolean) => Promise<MoodlePageResult<T>>,
  initial: boolean, visible: boolean, interval = 300_000) {
  // `failures` counts the refreshes of `source` that ended in an error.
  const [snapshot, setSnapshot] = useState<MoodlePageResult<T> & { source: typeof read; failures: number }>();
  // The source an update is running for, whoever asked for it.
  const [loading, setLoading] = useState<typeof read>();
  const pending = useRef<Promise<void> | undefined>(undefined);
  const last = useRef(0);
  const generation = useRef(0);
  const refresh = useCallback((signal?: AbortSignal) => {
    const current = generation.current;
    async function load() {
      try {
        const result = await read(!!signal);
        if (current !== generation.current || signal?.aborted) return;
        setSnapshot(previous => ({ source: read, error: result.error, reason: result.reason, failure: result.failure,
          failures: failuresOf(previous, read) + (result.error ? 1 : 0),
          snapshotAt: result.data !== undefined ? result.snapshotAt : previous?.source === read ? previous.snapshotAt : undefined,
          data: result.data !== undefined ? result.data : previous?.source === read ? previous.data : undefined }));
      } catch {
        if (current === generation.current && !signal?.aborted) {
          setSnapshot(previous => ({ ...previous, source: read, error: "unavailable", reason: undefined, failure: undefined,
            data: previous?.source === read ? previous.data : undefined,
            failures: failuresOf(previous, read) + 1 }));
        }
      } finally {
        if (current === generation.current) {
          if (!signal?.aborted) last.current = Date.now();
          pending.current = undefined;
          setLoading(undefined);
        }
      }
    }
    if (!pending.current) setLoading(() => read);
    return pending.current ??= load();
  }, [read]);
  useEffect(() => {
    if (initial) void refresh();
    return () => { generation.current++; pending.current = undefined; };
  }, [refresh, initial]);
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
    failures: result?.failures ?? 0, refreshing: loading === read, refresh, updateData };
}
