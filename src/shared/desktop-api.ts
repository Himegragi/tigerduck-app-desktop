import type { Localization } from "./localization.mjs";

export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
  getLocalization: "app:get-localization",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
  getLocalization(): Promise<Localization>;
}
