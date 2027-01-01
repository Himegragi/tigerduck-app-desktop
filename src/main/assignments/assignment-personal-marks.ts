import { accountCacheKey } from "../account-cache-key";
import { isAssignmentPersonalMark, type AssignmentPersonalMark, type AssignmentPersonalMarks } from "../../shared/assignment-personal-marks";
import type { LocalCache } from "../local-cache";

type SavedMark = AssignmentPersonalMark | "locally_completed" | "ignored";

export interface AssignmentMarkEdit<Mark extends SavedMark = AssignmentPersonalMark> {
  mark: Mark | null;
  editedAt: string;
}

interface AssignmentMarkState<Mark extends SavedMark = AssignmentPersonalMark> {
  marks: Partial<Record<number, Mark>>;
  pending: Record<string, AssignmentMarkEdit<Mark>>;
  revision?: number;
  /** Pre-sync choices with no edit time and no corresponding server override yet. */
  localOnly?: string[];
}

type SavedState = AssignmentMarkState<SavedMark>;
type SavedMarks = Record<string, SavedState["marks"] | SavedState>;

export const assignmentPersonalMarksPath = "assignment-marks/marks.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAssignmentKey(id: string) {
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
}

export function isIgnoredMark(value: unknown): value is SavedMark {
  return isAssignmentPersonalMark(value) || value === "locally_completed" || value === "ignored";
}

function isMarks(value: unknown): value is SavedState["marks"] {
  return isRecord(value) && Object.entries(value).every(([id, mark]) =>
    isAssignmentKey(id) && isIgnoredMark(mark));
}

function isMarkState(value: unknown): value is SavedState {
  return isRecord(value) && isMarks(value.marks) && isRecord(value.pending) &&
    (value.localOnly === undefined || (Array.isArray(value.localOnly) &&
      value.localOnly.every((id) => typeof id === "string" && isAssignmentKey(id)))) &&
    (value.revision === undefined || (typeof value.revision === "number" &&
      Number.isSafeInteger(value.revision) && value.revision >= 0)) &&
    Object.entries(value.pending).every(([id, edit]) => isAssignmentKey(id) && isRecord(edit) &&
      (edit.mark === null || isIgnoredMark(edit.mark)) &&
      typeof edit.editedAt === "string" && Number.isFinite(Date.parse(edit.editedAt)));
}

export function isSavedAssignmentPersonalMarks(value: unknown): value is SavedMarks {
  return isRecord(value) && Object.entries(value).every(([account, marks]) =>
    /^[a-f0-9]{64}$/.test(account) && (isMarks(marks) || isMarkState(marks)));
}

function isCurrentFormat(saved: SavedState): saved is AssignmentMarkState {
  return Object.values(saved.marks).every(isAssignmentPersonalMark) &&
    Object.values(saved.pending).every(({ mark }) => mark === null || isAssignmentPersonalMark(mark));
}

function markState(saved: SavedMarks[string] | undefined): AssignmentMarkState {
  const state = saved && "pending" in saved ? saved : { marks: saved ?? {}, pending: {} };
  if (isCurrentFormat(state)) return state;
  const marks: AssignmentPersonalMarks = {};
  for (const id of Object.keys(state.marks)) marks[Number(id)] = "archived";
  const pending: AssignmentMarkState["pending"] = {};
  for (const [id, { mark, editedAt }] of Object.entries(state.pending)) {
    pending[id] = { mark: mark === null ? null : "archived", editedAt };
    if (mark === null) delete marks[Number(id)];
    else marks[Number(id)] = "archived";
  }
  return { ...state, marks, pending };
}

export class AssignmentPersonalMarkStore {
  constructor(private readonly cache: LocalCache<SavedMarks>) {}

  async read(studentId: string, isCurrent: () => boolean): Promise<AssignmentPersonalMarks> {
    const state = await this.readState(studentId, isCurrent);
    if (!isCurrent()) throw new Error("School session changed");
    return state.marks;
  }

  async readState(studentId: string, isCurrent: () => boolean): Promise<AssignmentMarkState> {
    const account = accountCacheKey(studentId);
    let state: AssignmentMarkState | undefined;
    try {
      // Read and migrate in the same cache queue as edits. A failed atomic replacement
      // leaves the original on disk for retry, but the verified read is still usable.
      await this.cache.update((previous) => {
        const saved = previous?.[account];
        state = markState(saved);
        if (saved && state !== saved) return { ...previous, [account]: state };
      }, undefined, isCurrent);
    } catch (error) {
      if (!state) throw error;
    }
    if (!isCurrent() || !state) throw new Error("School session changed");
    return state;
  }

  set(studentId: string, id: number, mark: AssignmentPersonalMark | null, isCurrent: () => boolean): Promise<void> {
    const editedAt = new Date().toISOString();
    return this.update(studentId, (previous) => isCurrent() ? ({
      ...previous,
      localOnly: previous.localOnly?.filter((key) => key !== String(id)),
      marks: withMark(previous.marks, id, mark),
      pending: { ...previous.pending, [id]: { mark, editedAt } },
    }) : undefined);
  }

  update(studentId: string, next: (previous: AssignmentMarkState) => AssignmentMarkState | undefined) {
    const account = accountCacheKey(studentId);
    return this.cache.update((previous) => {
      const state = next(markState(previous?.[account]));
      return state && { ...previous, [account]: state };
    });
  }
}

export function withMark(marks: AssignmentPersonalMarks, id: string | number, mark: AssignmentPersonalMark | null) {
  const updated = { ...marks };
  if (mark === null) delete updated[Number(id)];
  else updated[Number(id)] = mark;
  return updated;
}
