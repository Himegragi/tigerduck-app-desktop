import { app } from "electron";
import { AppImageUpdater, NsisUpdater } from "electron-updater";
import { constants, copyFileSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

class AtomicAppImageUpdater extends AppImageUpdater {
  private readonly original;

  constructor(private readonly image: string) {
    super();
    this.original = statSync(image);
  }

  protected override doInstall() {
    const download = this.installerPath;
    if (!download) return false;

    // Stage on the destination filesystem so a failed copy leaves the current image runnable.
    const staging = mkdtempSync(join(dirname(this.image), ".tigerduck-update-"));
    const replacement = join(staging, "TigerDuck.AppImage");
    try {
      copyFileSync(download, replacement, constants.COPYFILE_EXCL);
      const current = statSync(this.image);
      if (current.dev !== this.original.dev || current.ino !== this.original.ino) return false;
      renameSync(replacement, this.image);
      return true;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
}

export async function checkForAppUpdate() {
  if (!app.isPackaged) return;

  try {
    let updater;
    if (process.platform === "win32") {
      updater = new NsisUpdater();
      updater.disableWebInstaller = true;
    } else if (process.platform === "linux" && process.env.APPIMAGE && isAbsolute(process.env.APPIMAGE)) {
      updater = new AtomicAppImageUpdater(realpathSync(process.env.APPIMAGE));
    } else {
      return;
    }

    updater.on("update-downloaded", ({ version }) => {
      console.info(`TigerDuck update ${version} ready to install on quit`);
    });
    const update = await updater.checkForUpdates();
    await update?.downloadPromise;
  } catch {
    // electron-updater logs check, download and install failures through its error listener.
  }
}
