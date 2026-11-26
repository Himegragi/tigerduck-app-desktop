export const IPC_CHANNELS = {
  getAppVersion: "app:get-version",
} as const;

export interface DesktopApi {
  getAppVersion(): Promise<string>;
}
