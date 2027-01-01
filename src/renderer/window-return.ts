import { useEffect } from "react";

const returnEvent = "tigerduck:return";

/** Runs `onReturn` each time the student switches back to this window. */
export function useWindowReturn(onReturn: () => void) {
  useEffect(() => {
    window.addEventListener("focus", onReturn);
    window.addEventListener(returnEvent, onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      window.removeEventListener(returnEvent, onReturn);
    };
  }, [onReturn]);
}

/** Refreshes as a return to the window does, like the Mac app after trusting a changed certificate. */
export function returnToWindow() {
  window.dispatchEvent(new Event(returnEvent));
}

// Like the Mac revision poller: returning checks TigerSync at most once every 10 seconds,
// and not while a check is still running.
const tigerSyncReturnInterval = 10_000;
let lastTigerSyncAt: number | undefined;
let tigerSyncRunning = false;
let tigerSyncWait: number | undefined;

export function syncTigerSyncOnReturn() {
  if (tigerSyncRunning) return;
  window.clearTimeout(tigerSyncWait);
  const elapsed = lastTigerSyncAt === undefined ? Infinity : Math.max(0, Date.now() - lastTigerSyncAt);
  const delay = Math.max(0, tigerSyncReturnInterval - elapsed);
  if (delay === 0) syncTigerSync();
  else tigerSyncWait = window.setTimeout(syncTigerSync, delay);
}

function syncTigerSync() {
  tigerSyncWait = undefined;
  if (tigerSyncRunning) return;
  tigerSyncRunning = true;
  lastTigerSyncAt = Date.now();
  void window.tigerDuck.requestTigerSync(true).catch(() => {}).finally(() => {
    tigerSyncRunning = false;
  });
}

// Like the Mac app: returning refreshes Moodle assignments only when both the last complete
// fetch and the last refresh on return are at least a minute old.
const assignmentReturnInterval = 60_000;
let assignmentsFetchedAt: number | undefined;
let assignmentReturnAt: number | undefined;

export async function refreshAssignments(partOfGlobalRefresh = false) {
  const result = await window.tigerDuck.refreshAssignments(partOfGlobalRefresh);
  if (!("error" in result)) assignmentsFetchedAt = Date.now();
  return result;
}

export function assignmentsDueOnReturn() {
  const now = Date.now();
  const due = [assignmentsFetchedAt, assignmentReturnAt].every((at) =>
    at === undefined || now - at >= assignmentReturnInterval || now < at);
  if (due) assignmentReturnAt = now;
  return due;
}
