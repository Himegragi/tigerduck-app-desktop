import type { ElectronApplication } from "@playwright/test";
import { IPC_CHANNELS } from "../src/shared/desktop-api";
import { expect, skipStartupLogin, test } from "./fixtures/electron";
import { openSettings } from "./fixtures/settings";

test.use({ systemLanguages: ["en-US"] });

// Hold the first broadcast to Settings. The next broadcast delivers its newer snapshot first.
async function delayFirstBroadcast(desktop: ElectronApplication, replay = true) {
  await desktop.evaluate(({ BrowserWindow }, { channel, replay }) => {
    const contents = BrowserWindow.getAllWindows().map(window => window.webContents)
      .find(contents => new URL(contents.getURL()).pathname.endsWith("/settings.html"))!;
    const send = contents.send.bind(contents);
    let held: unknown[] | undefined;
    contents.send = (name, ...args) => {
      if (name !== channel) return send(name, ...args);
      if (!held) {
        held = args;
        return;
      }
      send(name, ...args);
      if (replay) send(name, ...held);
      contents.send = send;
    };
  }, { channel: IPC_CHANNELS.deviceSettingsChanged, replay });
}

test("timetable switch uses the save reply before its broadcast", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const settings = await openSettings(desktop, page, "general");
  await delayFirstBroadcast(desktop);
  const periods = settings.getByRole("switch", { name: "Show all periods" });
  await periods.click();
  await expect(periods).toBeEnabled();
  await expect(periods).toBeChecked();
});

for (const delivery of ["coalesced", "delayed"]) {
  test(`Home switch accepts a conflicting save when its broadcast is ${delivery}`, async ({ desktop, page }) => {
    await skipStartupLogin(page);
    const settings = await openSettings(desktop, page, "general");
    await delayFirstBroadcast(desktop, delivery === "delayed");
    const dueDate = settings.getByRole("switch", { name: "Show full due date" });
    await dueDate.click();
    await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getDeviceSettings()).showAbsoluteAssignmentTime))
      .toBe(true);
    // Assert the final UI after every queued broadcast has actually reached this renderer.
    const broadcasts = await settings.evaluateHandle(count => ({
      received: new Promise<void>(resolve => {
        const unsubscribe = window.tigerDuck.onDeviceSettingsChanged(() => {
          if (--count === 0) {
            unsubscribe();
            resolve();
          }
        });
      }),
    }), delivery === "delayed" ? 2 : 1);
    await page.evaluate(() => window.tigerDuck.setDeviceSetting("showAbsoluteAssignmentTime", false));
    await broadcasts.evaluate(batch => batch.received);
    await expect(dueDate).toBeEnabled();
    await expect(dueDate).not.toBeChecked();
  });
}
