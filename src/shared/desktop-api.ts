import type { AssignmentRefresh, AssignmentSnapshot } from "./assignments";
import type { BulletinDetail, BulletinPage, CachedBulletinPage } from "./bulletins";
import type { Localization } from "./localization.mjs";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  getLocalization: "app:get-localization",
  getCachedBulletinList: "bulletins:cached-list",
  listBulletins: "bulletins:list",
  getCachedBulletin: "bulletins:cached-detail",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
  signInToSchool: "school:sign-in",
  getSchoolStudentId: "school:get-student-id",
  getCachedAssignments: "assignments:cached-list",
  refreshAssignments: "assignments:refresh",
} as const;

export type SchoolLoginError = "invalid-credentials" | "school-unavailable" | "unreachable";
export type SchoolLoginResult =
  | { ok: true; studentId: string }
  | { ok: false; error: SchoolLoginError };

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  getLocalization(): Promise<Localization>;
  getCachedBulletinList(): Promise<CachedBulletinPage | undefined>;
  listBulletins(cursor: number | null): Promise<BulletinPage>;
  getCachedBulletin(id: number): Promise<BulletinDetail | undefined>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
  signInToSchool(studentId: string, password: string): Promise<SchoolLoginResult>;
  getSchoolStudentId(): Promise<string | null>;
  getCachedAssignments(): Promise<AssignmentSnapshot | undefined>;
  refreshAssignments(): Promise<AssignmentRefresh>;
}
