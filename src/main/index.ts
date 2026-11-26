import { app, BrowserWindow, Menu } from "electron";
import { join } from "node:path";

app.on("window-all-closed", () => app.quit());

async function openWindow() {
  await app.whenReady();
  Menu.setApplicationMenu(null);

  const window = new BrowserWindow({
    show: false,
    width: 1050,
    height: 700,
    minWidth: 700,
    minHeight: 480,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  await window.loadFile(join(__dirname, "../renderer/index.html"));
  window.show();
}

void openWindow().catch((error: unknown) => {
  console.error("Unable to open TigerDuck", error);
  app.exit(1);
});
