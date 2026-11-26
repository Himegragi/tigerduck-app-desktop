import type { BulletinDetail, BulletinPage, BulletinTaxonomy } from "./bulletins";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  listBulletins: "bulletins:list",
  getBulletinTaxonomy: "bulletins:taxonomy",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  listBulletins(cursor: number | null): Promise<BulletinPage>;
  getBulletinTaxonomy(): Promise<BulletinTaxonomy>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
}
