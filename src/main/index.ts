import { app, BrowserWindow, Menu } from "electron";
import { join } from "node:path";
import { checkForAppUpdate } from "./app-updates";
import { registerDesktopIpc } from "./ipc";
import { AppLocalization } from "./localization";
import { createRendererSession, rendererUrl } from "./renderer-session";

app.on("window-all-closed", () => app.quit());

async function openWindow() {
  await app.whenReady();
  const localization = await AppLocalization.load();
  Menu.setApplicationMenu(null);

  const window = new BrowserWindow({
    show: false,
    title: localization.getCurrent().messages.app_name,
    width: 1050,
    height: 700,
    minWidth: 700,
    minHeight: 480,
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      session: createRendererSession(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
    },
  });

  window.webContents.on("will-frame-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  await registerDesktopIpc(window.webContents, localization);

  await window.loadURL(rendererUrl);
  window.show();
  void checkForAppUpdate();
}

// Only one process can reserve refresh sends against the saved profile.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void openWindow().catch((error: unknown) => {
    console.error("Unable to open TigerDuck", error);
    app.exit(1);
  });
}
