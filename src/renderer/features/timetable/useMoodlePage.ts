import { useCallback, useEffect, useRef, useState } from "react";
import type { MoodlePageResult } from "../../../shared/desktop-api";
import { useMoodleAutoRefresh } from "./useMoodleAutoRefresh";

export function useMoodlePage<T>(read: (scheduled: boolean) => Promise<MoodlePageResult<T>>,
  initial: boolean, visible: boolean, interval = 300_000) {
  const [snapshot, setSnapshot] = useState<MoodlePageResult<T> & { source: typeof read }>();
  const pending = useRef<Promise<void> | undefined>(undefined);
  const last = useRef(0);
  const generation = useRef(0);
  const refresh = useCallback((signal?: AbortSignal) => {
    const current = generation.current;
    async function load() {
      try {
        const result = await read(!!signal);
        if (current !== generation.current || signal?.aborted) return;
        setSnapshot(previous => ({ source: read, error: result.error,
          snapshotAt: result.data !== undefined ? result.snapshotAt : previous?.source === read ? previous.snapshotAt : undefined,
          data: result.data !== undefined ? result.data : previous?.source === read ? previous.data : undefined }));
      } catch {
        if (current === generation.current && !signal?.aborted) {
          setSnapshot(previous => ({ ...previous, source: read, error: "unavailable", data: previous?.source === read ? previous.data : undefined }));
        }
      } finally {
        if (current === generation.current) {
          if (!signal?.aborted) last.current = Date.now();
          pending.current = undefined;
        }
      }
    }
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
    setSnapshot(previous => previous?.source === read && previous.data !== undefined
      ? { ...previous, data: update(previous.data) } : previous);
  }
  return { snapshotAt: result?.snapshotAt, data: result?.data, error: result?.error, refresh, updateData };
}
