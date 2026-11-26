import type { BulletinDetail, BulletinPage, BulletinTaxonomy, CachedBulletinPage } from "./bulletins";
import type { Localization } from "./localization.mjs";
import type { CachedTimetable, TimetableRefresh } from "./timetable";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  getLocalization: "app:get-localization",
  getCachedBulletinList: "bulletins:cached-list",
  listBulletins: "bulletins:list",
  getBulletinTaxonomy: "bulletins:taxonomy",
  getCachedBulletin: "bulletins:cached-detail",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
  getReadBulletinIds: "bulletins:get-read-ids",
  setBulletinsRead: "bulletins:set-read",
  signInToSchool: "school:sign-in",
  getSchoolStudentId: "school:get-student-id",
  refreshTimetable: "timetable:refresh",
  getCachedTimetable: "timetable:cached",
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
  getBulletinTaxonomy(): Promise<BulletinTaxonomy>;
  getCachedBulletin(id: number): Promise<BulletinDetail | undefined>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
  getReadBulletinIds(): Promise<number[]>;
  setBulletinsRead(ids: number[], isRead: boolean): Promise<number[]>;
  signInToSchool(studentId: string, password: string): Promise<SchoolLoginResult>;
  getSchoolStudentId(): Promise<string | null>;
  refreshTimetable(): Promise<TimetableRefresh>;
  getCachedTimetable(): Promise<CachedTimetable | undefined>;
}
