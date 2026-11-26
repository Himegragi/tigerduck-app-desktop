import { app, ipcMain, type WebContents } from "electron";
import { IPC_CHANNELS, type DesktopApi } from "../shared/desktop-api";
import { rendererUrl } from "./renderer-session";

export function registerDesktopIpc(contents: WebContents) {
  ipcMain.handle(
    IPC_CHANNELS.getAppVersion,
    (event, ...args: unknown[]): Awaited<ReturnType<DesktopApi["getAppVersion"]>> => {
      const { sender, senderFrame } = event;
      if (sender !== contents || !senderFrame || senderFrame !== contents.mainFrame ||
          senderFrame.url !== rendererUrl || args.length !== 0) {
        throw new Error("Invalid app version request");
      }

      return app.getVersion();
    },
  );
}
