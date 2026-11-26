import { app, ipcMain, shell, type WebContents } from "electron";
import type { BulletinDetail } from "../shared/bulletins";
import { IPC_CHANNELS } from "../shared/desktop-api";
import { BulletinClient, isBulletinId } from "./bulletin-client";
import { readTestNetworkEndpoints, schoolSourceUrl } from "./network-endpoints";
import { rendererUrl } from "./renderer-session";
import { SchoolLogin } from "./school/school-login";

export function registerDesktopIpc(contents: WebContents) {
  const endpoints = readTestNetworkEndpoints();
  const bulletins = new BulletinClient(endpoints.backend);
  const school = new SchoolLogin(endpoints.school);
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
  handle(IPC_CHANNELS.signInToSchool, (...args) => {
    const [studentId, password] = args;
    if (args.length !== 2 ||
        typeof studentId !== "string" || !studentId.trim() || studentId.length > 128 ||
        typeof password !== "string" || !password || password.length > 4096) {
      throw new Error("Invalid school login request");
    }
    return school.signIn({ studentId, password });
  });
  handle(IPC_CHANNELS.getSchoolStudentId, (...args) => {
    if (args.length !== 0) throw new Error("Invalid school login status request");
    return school.getSession()?.studentId ?? null;
  });
}
