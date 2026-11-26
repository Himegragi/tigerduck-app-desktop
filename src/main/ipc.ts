import { app, ipcMain, shell, type WebContents } from "electron";
import { join } from "node:path";
import type { BulletinDetail } from "../shared/bulletins";
import { IPC_CHANNELS } from "../shared/desktop-api";
import type { Localization } from "../shared/localization.mjs";
import { BulletinCache } from "./bulletin-cache";
import { BulletinClient, isBulletinId, type FetchedBulletinDetail } from "./bulletin-client";
import { BulletinReadState } from "./bulletin-read-state";
import { LocalCache } from "./local-cache";
import { readTestNetworkEndpoints, schoolSourceUrl } from "./network-endpoints";
import { rendererUrl } from "./renderer-session";
import { SchoolLogin } from "./school/school-login";
import { SchoolTimetable } from "./timetable/timetable";
import { isOwnedTimetable } from "./timetable/timetable-cache";

export function registerDesktopIpc(contents: WebContents, localization: Localization) {
  const endpoints = readTestNetworkEndpoints();
  const bulletins = new BulletinClient(endpoints.backend);
  const bulletinCache = new BulletinCache(join(app.getPath("userData"), "feature-cache", "bulletins"));
  const school = new SchoolLogin(endpoints.school);
  const cacheDirectory = join(app.getPath("userData"), "feature-cache");
  const timetableCache = new LocalCache(join(cacheDirectory, "personal", "timetable", "current.json"), isOwnedTimetable);
  const timetable = new SchoolTimetable(
    school, timetableCache, cacheDirectory, endpoints,
    localization.locale.startsWith("zh") ? "zh" : "en",
  );
  const bulletinSources = new Map<number, string>();
  const bulletinReadState = new BulletinReadState(join(app.getPath("userData"), "bulletin-read-ids.json"));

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
  handle(IPC_CHANNELS.getCachedBulletinList, (...args) => {
    if (args.length !== 0) throw new Error("Invalid cached bulletin list request");
    return bulletinCache.readList();
  });
  handle(IPC_CHANNELS.listBulletins, async (...args) => {
    const [cursor] = args;
    if (args.length !== 1 || (cursor !== null && !isBulletinId(cursor))) {
      throw new Error("Invalid bulletin list request");
    }
    const page = await bulletins.list(cursor);
    await bulletinCache.recordPage(cursor, page);
    return page;
  });
  handle(IPC_CHANNELS.getBulletinTaxonomy, async (...args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin taxonomy request");
    try {
      const taxonomy = await bulletins.taxonomy();
      await bulletinCache.recordTaxonomy(taxonomy);
      return taxonomy;
    } catch (error) {
      const cached = await bulletinCache.readTaxonomy();
      if (cached) return cached;
      throw error;
    }
  });
  function toDesktopDetail({ sourceUrl, ...detail }: FetchedBulletinDetail): BulletinDetail {
    const source = schoolSourceUrl(sourceUrl, endpoints.school);
    if (source) bulletinSources.set(detail.id, source);
    else bulletinSources.delete(detail.id);
    return { ...detail, hasSource: source !== undefined };
  }

  handle(IPC_CHANNELS.getCachedBulletin, async (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid cached bulletin detail request");
    const detail = await bulletinCache.readDetail(args[0]);
    return detail && toDesktopDetail(detail);
  });
  handle(IPC_CHANNELS.getBulletin, async (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin detail request");
    const detail = await bulletins.detail(args[0]);
    await bulletinCache.recordDetail(detail);
    return toDesktopDetail(detail);
  });
  handle(IPC_CHANNELS.openBulletinSource, (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin source request");
    const source = bulletinSources.get(args[0]);
    if (!source) throw new Error("No school source URL for bulletin");
    return shell.openExternal(source);
  });
  handle(IPC_CHANNELS.getReadBulletinIds, (...args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin read state request");
    return bulletinReadState.getReadIds();
  });
  handle(IPC_CHANNELS.setBulletinsRead, (...args) => {
    const [ids, isRead] = args;
    if (args.length !== 2 || !Array.isArray(ids) || !ids.every(isBulletinId) || typeof isRead !== "boolean") {
      throw new Error("Invalid bulletin read state update");
    }
    return bulletinReadState.setRead(ids, isRead);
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
  handle(IPC_CHANNELS.refreshTimetable, (...args) => {
    if (args.length !== 0) throw new Error("Invalid timetable refresh request");
    return timetable.refresh();
  });
  handle(IPC_CHANNELS.getCachedTimetable, (...args) => {
    if (args.length !== 0) throw new Error("Invalid timetable cache request");
    return timetable.readCached();
  });
}
