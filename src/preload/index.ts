import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS, type DesktopApi } from "../shared/desktop-api";

const api: DesktopApi = {
  getAppVersion: () => ipcRenderer.invoke(IPC_CHANNELS.getAppVersion),
  listBulletins: (cursor) => ipcRenderer.invoke(IPC_CHANNELS.listBulletins, cursor),
  getBulletin: (id) => ipcRenderer.invoke(IPC_CHANNELS.getBulletin, id),
  openBulletinSource: (id) => ipcRenderer.invoke(IPC_CHANNELS.openBulletinSource, id),
  signInToSchool: (studentId, password) => ipcRenderer.invoke(IPC_CHANNELS.signInToSchool, studentId, password),
  getSchoolStudentId: () => ipcRenderer.invoke(IPC_CHANNELS.getSchoolStudentId),
};

contextBridge.exposeInMainWorld("tigerDuck", api);
