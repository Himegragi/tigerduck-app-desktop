import { app, ipcMain, shell, type WebContents } from "electron";
import { join } from "node:path";
import type { BulletinDetail } from "../shared/bulletins";
import { IPC_CHANNELS } from "../shared/desktop-api";
import type { Localization } from "../shared/localization.mjs";
import { BackendSession } from "./backend-session";
import { BulletinCache } from "./bulletin-cache";
import { BulletinClient, isBulletinId, type FetchedBulletinDetail } from "./bulletin-client";
import { BulletinReadState } from "./bulletin-read-state";
import { readTestNetworkEndpoints, schoolSourceUrl } from "./network-endpoints";
import { PersonalCaches } from "./personal-caches";
import { rendererUrl } from "./renderer-session";
import { SchoolLogin } from "./school/school-login";

export function registerDesktopIpc(contents: WebContents, localization: Localization) {
  const endpoints = readTestNetworkEndpoints();
  const userData = app.getPath("userData");
  const bulletins = new BulletinClient(endpoints.backend);
  const bulletinCache = new BulletinCache(join(userData, "feature-cache", "bulletins"));
  const personalCaches = new PersonalCaches(userData);
  const school = new SchoolLogin(endpoints.school);
  const backend = new BackendSession(userData, app.getVersion(), endpoints.backend);
  const bulletinSources = new Map<number, string>();
  const bulletinReadState = new BulletinReadState(join(userData, "bulletin-read-ids.json"));
  let signingOut: Promise<void> | undefined;

  async function clearAccount() {
    school.clearSession();
    const outcomes = await Promise.allSettled([
      personalCaches.clear(),
      bulletinReadState.clear(),
      backend.signOut(),
    ]);
    if (outcomes.some((outcome) => outcome.status === "rejected")) {
      throw new Error("Unable to clear local account data");
    }
  }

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
    if (signingOut) return [];
    return bulletinReadState.getReadIds();
  });
  handle(IPC_CHANNELS.setBulletinsRead, (...args) => {
    const [ids, isRead] = args;
    if (args.length !== 2 || !Array.isArray(ids) || !ids.every(isBulletinId) || typeof isRead !== "boolean") {
      throw new Error("Invalid bulletin read state update");
    }
    if (signingOut) return [];
    return bulletinReadState.setRead(ids, isRead);
  });
  handle(IPC_CHANNELS.signInToSchool, async (...args) => {
    const [studentId, password] = args;
    if (args.length !== 2 ||
        typeof studentId !== "string" || !studentId.trim() || studentId.length > 128 ||
        typeof password !== "string" || !password || password.length > 4096) {
      throw new Error("Invalid school login request");
    }
    if (signingOut) return { ok: false, error: "school-unavailable" } as const;
    const result = await school.signIn({ studentId, password });
    const session = school.getSession();
    if (!result.ok || !session) return result;
    const backendError = await backend.signIn(session);
    if (school.getSession() !== session) return { ok: false, error: "school-unavailable" } as const;
    return backendError ? { ...result, backendError } : result;
  });
  handle(IPC_CHANNELS.getSchoolStudentId, (...args) => {
    if (args.length !== 0) throw new Error("Invalid school login status request");
    return school.getSession()?.studentId ?? null;
  });
  handle(IPC_CHANNELS.signOut, (...args) => {
    if (args.length !== 0) throw new Error("Invalid sign-out request");
    if (signingOut) return signingOut;
    signingOut = clearAccount().finally(() => {
      signingOut = undefined;
    });
    return signingOut;
  });
}
