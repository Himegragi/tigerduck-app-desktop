import { app, Menu } from "electron";
import { IPC_CHANNELS } from "../shared/desktop-api";
import { checkForAppUpdate } from "./app-updates";
import { BackendEndpoint } from "./backend-endpoint";
import { followColorTheme } from "./color-theme";
import { DeviceSettingsStore, registerDeviceSettingsIpc } from "./device-settings";
import { DesktopWindows } from "./desktop-windows";
import { registerDesktopIpc } from "./ipc";
import { registerLicensesIpc } from "./licenses";
import { finishCacheWrites } from "./local-cache";
import { AppLocalization } from "./localization";
import { readTestNetworkEndpoints, trustTestCertificateAuthority } from "./network-endpoints";

declare const TIGERDUCK_TEST_BUILD: boolean;

function timetableLink(args: string[]) {
  const link = args.find(arg => /^tigerduck:\/\/share(?:[/?#]|$)/.test(arg));
  if (link) return "HTTPS://SHARE.TIGERDUCK.APP" + link.slice("tigerduck://share".length).split(/[?#]/, 1)[0];
}

let pendingLink = timetableLink(process.argv);

trustTestCertificateAuthority();

app.on("window-all-closed", () => app.quit());

// Saves and sign-outs run in the background, so quitting first waits for the ones already started.
let cacheWritesFinished = false;
app.on("before-quit", (event) => {
  if (cacheWritesFinished) return;
  event.preventDefault();
  void finishCacheWrites().finally(() => {
    cacheWritesFinished = true;
    app.quit();
  });
});

async function openWindow() {
  await app.whenReady();
  const [localization, deviceSettings, backendEndpoint] = await Promise.all([
    AppLocalization.load(),
    DeviceSettingsStore.load(),
    BackendEndpoint.load(app.getPath("userData"), readTestNetworkEndpoints().backend),
  ]);
  followColorTheme(deviceSettings);
  Menu.setApplicationMenu(null);

  const windows = new DesktopWindows(() => localization.getCurrent().messages.app_name);
  windows.handle(IPC_CHANNELS.takeTimetableLink, () => {
    const link = pendingLink;
    pendingLink = undefined;
    return link;
  });
  registerDesktopIpc(windows, localization, backendEndpoint, deviceSettings);
  registerDeviceSettingsIpc(windows, deviceSettings);
  registerLicensesIpc(windows);
  if (TIGERDUCK_TEST_BUILD) {
    Reflect.set(globalThis, "TIGERDUCK_TEST_OPEN_WINDOW", () => windows.open("main"));
  }

  const main = await windows.open("main");
  // Closing the main window ends the app, closing any settings window with it.
  main.once("closed", () => app.quit());
  void checkForAppUpdate();
  return main;
}

// Only one process can reserve refresh sends against the saved profile.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const opening = openWindow();
  app.on("second-instance", (_event, args) => {
    const link = timetableLink(args);
    if (!link) return;
    pendingLink = link;
    void opening.then(main => {
      if (main.isDestroyed()) return;
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
      main.webContents.send(IPC_CHANNELS.timetableLinkAvailable);
    });
  });
  void opening.catch((error: unknown) => {
    console.error("Unable to open TigerDuck", error);
    app.exit(1);
  });
}
