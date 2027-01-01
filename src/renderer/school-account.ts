import { useEffect, useRef, useState } from "react";
import type { SchoolLoginSuccess } from "../shared/desktop-api";
import type { Messages } from "../shared/localization.mjs";

/** Mac's ImportedClassTableStore.requestSignOut lists each kind of data that will be lost. */
export async function signOutMessage(messages: Messages): Promise<string> {
  const [unsynced, imports] = await Promise.all([
    window.tigerDuck.deletesUnsyncedData().catch(() => true),
    window.tigerDuck.getImportedTimetables().then(people => people.length > 0).catch(() => true),
  ]);
  return [
    unsynced && messages.settings_sign_out_unsynced_data,
    imports && messages.settings_sign_out_imported_tables,
  ].filter(Boolean).join("\n");
}

export type SchoolAccountUpdate =
  | { kind: "current"; studentId: string | null }
  | { kind: "signed-in"; studentId: string; login: SchoolLoginSuccess }
  | { kind: "signed-out"; studentId: null };

/**
 * Follows the school account across windows: `onUpdate` first receives the current student ID,
 * then every sign-in (with its result) and sign-out, whichever window it happened in.
 */
export function useSchoolAccount(onUpdate: (update: SchoolAccountUpdate) => void) {
  const listener = useRef(onUpdate);
  useEffect(() => {
    listener.current = onUpdate;
  });

  useEffect(() => {
    let active = true;
    let changed = false;
    const unsubscribe = window.tigerDuck.onSchoolAccountChanged((login) => {
      changed = true;
      listener.current(login
        ? { kind: "signed-in", studentId: login.studentId, login }
        : { kind: "signed-out", studentId: null });
    });
    // A sign-in or sign-out that lands first is newer than this read.
    const current = (studentId: string | null) => {
      if (active && !changed) listener.current({ kind: "current", studentId });
    };
    void window.tigerDuck.getSchoolStudentId().then(current, () => current(null));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
}

/** The signed-in student ID: `undefined` until known, `null` when signed out. */
export function useSchoolStudentId() {
  const [studentId, setStudentId] = useState<string | null>();
  useSchoolAccount((update) => setStudentId(update.studentId));
  return studentId;
}
