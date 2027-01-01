export const weekdays = ["M", "T", "W", "R", "F", "S", "U"] as const;
export type Weekday = (typeof weekdays)[number];

export const periods = {
  "1": ["08:10", "09:00"],
  "2": ["09:10", "10:00"],
  "3": ["10:20", "11:10"],
  "4": ["11:20", "12:10"],
  "5": ["12:20", "13:10"],
  "6": ["13:20", "14:10"],
  "7": ["14:20", "15:10"],
  "8": ["15:30", "16:20"],
  "9": ["16:30", "17:20"],
  "10": ["17:30", "18:20"],
  A: ["18:25", "19:15"],
  B: ["19:20", "20:10"],
  C: ["20:15", "21:05"],
  D: ["21:10", "22:00"],
} as const;

export interface ClassMeeting {
  weekday: Weekday;
  period: string;
  room: string;
}

export interface TimetableCourse {
  courseNo: string;
  schoolName: string;
  instructor?: string;
  meetings: ClassMeeting[];
  enrollment?: CourseEnrollment;
}

export interface CourseEnrollment {
  dimension: string;
  allYear: string;
  requireOption: string;
  credits: number;
  enrolledCount?: number;
  maxCount?: number;
}

export interface CatalogConflict {
  weekday: Weekday;
  period: string;
  existing: string[];
}

export interface CatalogCourse extends TimetableCourse {
  instructor: string;
  credits: string;
  department: string;
  dimension: string;
  intensive: boolean;
  alliance: boolean;
  englishTaught: boolean;
  alternateName?: string;
  alternateInstructor?: string;
}

export interface Timetable {
  semester: string;
  courses: TimetableCourse[];
}

export interface PenPalAllows {
  liveClassTable: boolean;
  clubs: boolean;
  assignments: boolean;
}

export type PenPalPausedBy = "me" | "them" | "both";

/**
 * The backend pairing state a pen pal entry in the class table list carries (#216): what the
 * backend last said of the pairing, and what was last read of the other student. The local
 * imported copies (`penPal` absent) never carry this and never update from the backend.
 * Follow-ups build on it: #217 pairing writes, #218 confirmation, #219 alias/section document,
 * #226 course-change integration read `pairingId`, `allowsMe`/`iAllow` and the versions here.
 */
export interface PenPalState {
  /** The backend pairing's ID, the same for both students. Differs from the local entry id. */
  pairingId: string;
  /** The other student's name as the backend holds it, when it gave one. */
  name?: string;
  pairedAt: string;
  /** What the other student lets this device read. */
  allowsMe: PenPalAllows;
  /** What this device lets the other student read. Written only by #218/#219 follow-ups. */
  iAllow: PenPalAllows;
  paused: boolean;
  pausedBy?: PenPalPausedBy;
  /** The class-table version the backend list last announced; `"0"` when it would refuse a read. */
  listedClassTableVersion?: string;
  /** The version the last applied class-table answer named. */
  appliedClassTableVersion?: string;
  /** The owner's colours as `#RRGGBB` (or null), by semester then course number. */
  colors: Record<string, Record<string, string | null>>;
  /** When the class table was last read from the backend, for the frozen mark's day. */
  lastReadAt?: string;
}

export type PenPalVisibility = "live" | "paused" | "frozen" | "not-shared";

/** Whether the backend would answer a live class-table read now, as the list last said (Mac `mayRead`). */
export function penPalMayReadClassTable(state: PenPalState): boolean {
  return !state.paused && state.allowsMe.liveClassTable &&
    state.listedClassTableVersion !== undefined && state.listedClassTableVersion !== "0";
}

/**
 * How a pen pal's entry presents (Mac `ClassTableListMark`): live while the owner shares and
 * reads answer, paused while either side paused, frozen on the last read table once the owner
 * stopped sharing, and not-shared while nothing was ever read and nothing is shared.
 */
export function penPalVisibility(person: ImportedTimetable): PenPalVisibility | undefined {
  const state = person.penPal;
  if (!state) return undefined;
  if (state.paused) return "paused";
  if (state.allowsMe.liveClassTable && state.listedClassTableVersion !== "0") return "live";
  if (state.appliedClassTableVersion !== undefined || person.terms.some(term => term.courses.length > 0)) {
    return "frozen";
  }
  return "not-shared";
}

/** Where the class table switcher lists someone (Mac `ImportedPerson.Placement`). */
export type ImportedPlacement = "rotation" | "longPressMenu" | "other";

/** What a pen pal is called until the student names them (Mac `PenPalStudent.defaultNickname`). */
export function penPalDefaultNickname(person: Pick<ImportedTimetable, "studentId" | "penPal">): string {
  return person.penPal?.name ? person.penPal.name : person.studentId;
}

export interface ImportedTimetable {
  id: string;
  studentId: string;
  nickname: string;
  /** The switcher section; absent reads as `rotation`. On pen pals this is the synced document's. */
  placement?: ImportedPlacement;
  /**
   * `courseNos` is present only on pen pal terms: every number the backend listed, including
   * ones the school has not described yet. Plain imported copies carry details only.
   */
  terms: (Timetable & { courseNos?: string[] })[];
  /** Present only while this entry is a backend pen pal; absent for share-code copies. */
  penPal?: PenPalState;
}

export interface CachedTimetable {
  data: Timetable;
  lastUpdatedAt: string;
  courseColors?: Record<string, string>;
}

export type TimetableRefresh =
  | { status: "updated"; snapshot: CachedTimetable }
  /** `sign-in-failed` pauses the refresh and keeps the previous timetable and source status. */
  | { status: "offline" | "session-expired" | "sign-in-failed" | "unavailable" };

export function isWeekday(value: unknown): value is Weekday {
  return weekdays.some((day) => day === value);
}
