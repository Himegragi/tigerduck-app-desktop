import type { BulletinDetail, BulletinPage } from "./bulletins";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  listBulletins: "bulletins:list",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
  getReadBulletinIds: "bulletins:get-read-ids",
  setBulletinsRead: "bulletins:set-read",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  listBulletins(cursor: number | null): Promise<BulletinPage>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
  getReadBulletinIds(): Promise<number[]>;
  setBulletinsRead(ids: number[], isRead: boolean): Promise<number[]>;
}
