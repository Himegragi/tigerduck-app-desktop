import { app, ipcMain, type WebContents } from "electron";
import { IPC_CHANNELS } from "../shared/desktop-api";
import type { Localization } from "../shared/localization.mjs";
import { rendererUrl } from "./renderer-session";

export function registerDesktopIpc(contents: WebContents, localization: Localization) {
  const reads = {
    [IPC_CHANNELS.getAppVersion]: () => app.getVersion(),
    [IPC_CHANNELS.getLocalization]: () => localization,
  };
  for (const [channel, read] of Object.entries(reads)) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      const { sender, senderFrame } = event;
      if (sender !== contents || !senderFrame || senderFrame !== contents.mainFrame ||
          senderFrame.url !== rendererUrl || args.length !== 0) {
        throw new Error(`Invalid request for ${channel}`);
      }

      return read();
    });
  }
}
