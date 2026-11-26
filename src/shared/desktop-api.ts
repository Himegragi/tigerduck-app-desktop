import type { BulletinDetail, BulletinPage } from "./bulletins";
import type { Localization } from "./localization.mjs";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  getLocalization: "app:get-localization",
  listBulletins: "bulletins:list",
  getBulletin: "bulletins:detail",
  openBulletinSource: "bulletins:open-source",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  getLocalization(): Promise<Localization>;
  listBulletins(cursor: number | null): Promise<BulletinPage>;
  getBulletin(id: number): Promise<BulletinDetail>;
  openBulletinSource(id: number): Promise<void>;
}
