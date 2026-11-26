import type { BulletinDetail, BulletinPage } from "./bulletins";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  listBulletins: "bulletins:list",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
  signInToSchool: "school:sign-in",
  getSchoolStudentId: "school:get-student-id",
} as const;

export type SchoolLoginError = "invalid-credentials" | "school-unavailable" | "unreachable";
export type SchoolLoginResult =
  | { ok: true; studentId: string }
  | { ok: false; error: SchoolLoginError };

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  listBulletins(cursor: number | null): Promise<BulletinPage>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
  signInToSchool(studentId: string, password: string): Promise<SchoolLoginResult>;
  getSchoolStudentId(): Promise<string | null>;
}
