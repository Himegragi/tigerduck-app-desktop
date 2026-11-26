import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS, type DesktopApi } from "../shared/desktop-api";

const api: DesktopApi = {
  getAppVersion: () => ipcRenderer.invoke(IPC_CHANNELS.getAppVersion),
  getLocalization: () => ipcRenderer.invoke(IPC_CHANNELS.getLocalization),
};

contextBridge.exposeInMainWorld("tigerDuck", api);
