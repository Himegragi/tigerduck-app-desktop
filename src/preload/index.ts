import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS, type DesktopApi } from "../shared/desktop-api";

const api: DesktopApi = {
  getAppVersion: () => ipcRenderer.invoke(IPC_CHANNELS.getAppVersion),
  listBulletins: (cursor) => ipcRenderer.invoke(IPC_CHANNELS.listBulletins, cursor),
  getBulletin: (id) => ipcRenderer.invoke(IPC_CHANNELS.getBulletin, id),
  openBulletinSource: (id) => ipcRenderer.invoke(IPC_CHANNELS.openBulletinSource, id),
  getReadBulletinIds: () => ipcRenderer.invoke(IPC_CHANNELS.getReadBulletinIds),
  setBulletinsRead: (ids, isRead) => ipcRenderer.invoke(IPC_CHANNELS.setBulletinsRead, ids, isRead),
};

contextBridge.exposeInMainWorld("tigerDuck", api);
