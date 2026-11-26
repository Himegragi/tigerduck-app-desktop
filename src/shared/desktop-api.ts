import type { BulletinDetail, BulletinPage } from "./bulletins";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  listBulletins: "bulletins:list",
  getBulletin: "bulletins:detail",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  listBulletins(): Promise<BulletinPage>;
  getBulletin(id: number): Promise<BulletinDetail>;
}
