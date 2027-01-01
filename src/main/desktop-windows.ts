// eslint-disable-next-line no-restricted-imports -- This module owns the guarded IPC registration helper.
import { BrowserWindow, ipcMain, type BrowserWindowConstructorOptions, type IpcMainInvokeEvent, type Session, type WebContents } from "electron";
import { join } from "node:path";
import { createRendererSession, desktopPageUrl, type DesktopPage } from "./renderer-session";

const sizes: Record<DesktopPage, BrowserWindowConstructorOptions> = {
  main: { width: 1050, height: 700, minWidth: 700, minHeight: 480 },
  // The Mac app's settings window has a fixed 580×480 content area.
  settings: { width: 580, height: 480, useContentSize: true, resizable: false, maximizable: false, fullscreenable: false },
  // The Mac app's licences window opens at 900×600 and can be resized.
  licenses: { width: 900, height: 600, useContentSize: true },
};

/** The windows the desktop app opened itself. Only their pages may call the desktop API. */
export class DesktopWindows {
  private readonly pages = new Map<WebContents, string>();
  private readonly closedListeners = new Set<() => void>();
  private readonly singles = new Map<DesktopPage, Promise<BrowserWindow>>();
  private session?: Session;

  constructor(private readonly title: () => string) {}

  async open(page: DesktopPage) {
    const url = desktopPageUrl(page);
    this.session ??= createRendererSession();
    const window = new BrowserWindow({
      show: false,
      title: this.title(),
      ...(process.platform === "linux" && { icon: join(__dirname, "icon.png") }),
      ...sizes[page],
      webPreferences: {
        preload: join(__dirname, "../preload/index.cjs"),
        session: this.session,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webviewTag: false,
      },
    });
    const contents = window.webContents;
    this.pages.set(contents, url);
    contents.on("will-frame-navigate", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.once("destroyed", () => {
      this.pages.delete(contents);
      if (this.pages.size === 0) this.closedListeners.forEach((listener) => listener());
    });

    await window.loadURL(url);
    window.show();
    return window;
  }

  /** Opens the one window showing `page`, or brings it to the front when it is already open. */
  async show(page: DesktopPage) {
    const pending = this.singles.get(page);
    if (pending) {
      const window = await pending;
      if (!window.isDestroyed()) {
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
        return window;
      }
    }

    const opening = this.open(page);
    this.singles.set(page, opening);
    const forget = () => {
      if (this.singles.get(page) === opening) this.singles.delete(page);
    };
    try {
      const window = await opening;
      window.once("closed", forget);
      return window;
    } catch (error) {
      forget();
      throw error;
    }
  }

  /**
   * Answers `channel` only for the main frame of a page these windows opened; any other sender is
   * refused before `listener` runs. `sender` is the asking page.
   */
  handle<T>(channel: string, listener: (args: unknown[], sender: WebContents) => T) {
    // eslint-disable-next-line no-restricted-syntax -- The helper validates the sender before invoking the handler.
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!this.isDesktopRequest(event)) throw new Error("Invalid desktop request sender");
      return listener(args, event.sender);
    });
  }

  private isDesktopRequest({ sender, senderFrame }: IpcMainInvokeEvent) {
    const url = this.pages.get(sender);
    return url !== undefined && !!senderFrame && senderFrame === sender.mainFrame && senderFrame.url === url;
  }

  broadcast(channel: string, ...args: unknown[]) {
    for (const contents of this.pages.keys()) {
      if (!contents.isDestroyed()) contents.send(channel, ...args);
    }
  }

  /** Sends only to the windows showing `page`, for events the Mac app shows in one kind of window. */
  send(page: DesktopPage, channel: string, ...args: unknown[]) {
    const url = desktopPageUrl(page);
    for (const [contents, pageUrl] of this.pages) {
      if (pageUrl === url && !contents.isDestroyed()) contents.send(channel, ...args);
    }
  }

  /**
   * Keeps screenshots and recordings from showing the window's contents, like the Mac app's
   * screen-capture protection. Best effort: Linux has no such protection, and Electron ignores it there.
   */
  setScreenCaptureProtected(contents: WebContents, isProtected: boolean) {
    BrowserWindow.fromWebContents(contents)?.setContentProtection(isProtected);
  }

  onAllClosed(listener: () => void) {
    this.closedListeners.add(listener);
  }
}
