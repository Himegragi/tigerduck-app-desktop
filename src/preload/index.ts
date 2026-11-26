import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS, type DesktopApi } from "../shared/desktop-api";

const api: DesktopApi = {
  getAppVersion: () => ipcRenderer.invoke(IPC_CHANNELS.getAppVersion),
  getLocalization: () => ipcRenderer.invoke(IPC_CHANNELS.getLocalization),
  listBulletins: (cursor) => ipcRenderer.invoke(IPC_CHANNELS.listBulletins, cursor),
  getBulletin: (id) => ipcRenderer.invoke(IPC_CHANNELS.getBulletin, id),
  openBulletinSource: (id) => ipcRenderer.invoke(IPC_CHANNELS.openBulletinSource, id),
};

contextBridge.exposeInMainWorld("tigerDuck", api);
