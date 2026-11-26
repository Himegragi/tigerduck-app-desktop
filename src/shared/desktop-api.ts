import type { BulletinPage } from "./bulletins";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  listBulletins: "bulletins:list",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  listBulletins(): Promise<BulletinPage>;
}
