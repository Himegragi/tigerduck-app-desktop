import { ipcMain, shell } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { IPC_CHANNELS } from "../shared/desktop-api";
import type { LicenseCatalog } from "../shared/licenses";
import type { DesktopWindows } from "./desktop-windows";

/** The licence list the build wrote beside the app. Read when first asked for, then kept. */
let catalog: Promise<LicenseCatalog> | undefined;

function readCatalog() {
  catalog ??= readFile(join(__dirname, "licenses.json"), "utf8").then((text) => JSON.parse(text) as LicenseCatalog);
  // A failed read is not kept, so the window can try again the next time it opens.
  catalog.catch(() => { catalog = undefined; });
  return catalog;
}

export function registerLicensesIpc(windows: DesktopWindows) {
  function handle(channel: string, operation: (...args: unknown[]) => unknown) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!windows.isDesktopRequest(event)) throw new Error("Invalid desktop request sender");
      return operation(...args);
    });
  }

  handle(IPC_CHANNELS.openLicensesWindow, async (...args) => {
    if (args.length !== 0) throw new Error("Invalid licenses window request");
    await windows.show("licenses");
  });
  handle(IPC_CHANNELS.getLicenses, (...args) => {
    if (args.length !== 0) throw new Error("Invalid licenses request");
    return readCatalog();
  });
  // The screen names a package; only a website the build recorded for it is opened.
  handle(IPC_CHANNELS.openLicenseWebsite, async (...args) => {
    if (args.length !== 1 || typeof args[0] !== "string") throw new Error("Invalid license website request");
    const url = (await readCatalog()).packages.find(({ identity }) => identity === args[0])?.url;
    if (!url) throw new Error("Invalid license website request");
    await shell.openExternal(url);
  });
}
