import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS, type DesktopApi } from "../shared/desktop-api";

const api: DesktopApi = {
  getAppVersion: () => ipcRenderer.invoke(IPC_CHANNELS.getAppVersion),
  listBulletins: () => ipcRenderer.invoke(IPC_CHANNELS.listBulletins),
};

contextBridge.exposeInMainWorld("tigerDuck", api);
