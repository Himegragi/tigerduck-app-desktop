import { app, ipcMain, type WebContents } from "electron";
import { IPC_CHANNELS } from "../shared/desktop-api";
import { BulletinClient } from "./bulletin-client";
import { readTestNetworkEndpoints } from "./network-endpoints";
import { rendererUrl } from "./renderer-session";

export function registerDesktopIpc(contents: WebContents) {
  const endpoints = readTestNetworkEndpoints();
  const bulletins = new BulletinClient(endpoints.backend);

  function handle<T>(channel: string, operation: (...args: unknown[]) => T) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      const { sender, senderFrame } = event;
      if (sender !== contents || !senderFrame || senderFrame !== contents.mainFrame ||
          senderFrame.url !== rendererUrl) {
        throw new Error("Invalid desktop request sender");
      }
      return operation(...args);
    });
  }

  handle(IPC_CHANNELS.getAppVersion, (...args) => {
    if (args.length !== 0) throw new Error("Invalid app version request");
    return app.getVersion();
  });
  handle(IPC_CHANNELS.listBulletins, (...args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin list request");
    return bulletins.list();
  });
}
