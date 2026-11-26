import { app, ipcMain, shell, type WebContents } from "electron";
import type { BulletinDetail } from "../shared/bulletins";
import { IPC_CHANNELS } from "../shared/desktop-api";
import type { Localization } from "../shared/localization.mjs";
import { BulletinClient, isBulletinId } from "./bulletin-client";
import { readTestNetworkEndpoints, schoolSourceUrl } from "./network-endpoints";
import { rendererUrl } from "./renderer-session";

export function registerDesktopIpc(contents: WebContents, localization: Localization) {
  const endpoints = readTestNetworkEndpoints();
  const bulletins = new BulletinClient(endpoints.backend);
  const bulletinSources = new Map<number, string>();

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
  handle(IPC_CHANNELS.getLocalization, (...args) => {
    if (args.length !== 0) throw new Error("Invalid localization request");
    return localization;
  });
  handle(IPC_CHANNELS.listBulletins, (...args) => {
    const [cursor] = args;
    if (args.length !== 1 || (cursor !== null && !isBulletinId(cursor))) {
      throw new Error("Invalid bulletin list request");
    }
    return bulletins.list(cursor);
  });
  handle(IPC_CHANNELS.getBulletin, async (...args): Promise<BulletinDetail> => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin detail request");
    const id = args[0];
    const { sourceUrl, ...detail } = await bulletins.detail(id);
    const source = schoolSourceUrl(sourceUrl, endpoints.school);
    if (source) bulletinSources.set(id, source);
    else bulletinSources.delete(id);
    return { ...detail, hasSource: source !== undefined };
  });
  handle(IPC_CHANNELS.openBulletinSource, (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin source request");
    const source = bulletinSources.get(args[0]);
    if (!source) throw new Error("No school source URL for bulletin");
    return shell.openExternal(source);
  });
}
