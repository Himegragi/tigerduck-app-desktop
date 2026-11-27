import { BrowserWindow, type IpcMainInvokeEvent, type Session, type WebContents } from "electron";
import { join } from "node:path";
import { createRendererSession, desktopPageUrl, type DesktopPage } from "./renderer-session";

const sizes: Record<DesktopPage, { width: number; height: number; minWidth: number; minHeight: number }> = {
  main: { width: 1050, height: 700, minWidth: 700, minHeight: 480 },
};

/** The windows the desktop app opened itself. Only their pages may call the desktop API. */
export class DesktopWindows {
  private readonly pages = new Map<WebContents, string>();
  private readonly focusListeners = new Set<() => void>();
  private readonly closedListeners = new Set<() => void>();
  private session?: Session;

  constructor(private readonly title: () => string) {}

  async open(page: DesktopPage) {
    const url = desktopPageUrl(page);
    this.session ??= createRendererSession();
    const window = new BrowserWindow({
      show: false,
      title: this.title(),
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
    contents.on("focus", () => this.focusListeners.forEach((listener) => listener()));
    contents.once("destroyed", () => {
      this.pages.delete(contents);
      if (this.pages.size === 0) this.closedListeners.forEach((listener) => listener());
    });

    await window.loadURL(url);
    window.show();
    return window;
  }

  isDesktopRequest({ sender, senderFrame }: IpcMainInvokeEvent) {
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

  onFocus(listener: () => void) {
    this.focusListeners.add(listener);
  }

  onAllClosed(listener: () => void) {
    this.closedListeners.add(listener);
  }
}
