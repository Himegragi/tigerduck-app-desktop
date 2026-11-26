import type { BulletinDetail, BulletinPage, CachedBulletinPage } from "./bulletins";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  getCachedBulletinList: "bulletins:cached-list",
  listBulletins: "bulletins:list",
  getCachedBulletin: "bulletins:cached-detail",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  getCachedBulletinList(): Promise<CachedBulletinPage | undefined>;
  listBulletins(cursor: number | null): Promise<BulletinPage>;
  getCachedBulletin(id: number): Promise<BulletinDetail | undefined>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
}
