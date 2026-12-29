import { mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "./fixtures/network";
import { fakeTimetable } from "./fixtures/timetable";
import { fakeTigerDuckSession } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

const output = process.env.TIGERDUCK_217_EVIDENCE;
const ownId = "B00015990";

async function capturePenpal(page: import("@playwright/test").Page, name: string, dialogName: string) {
  const dialog = page.getByRole("dialog", { name: dialogName });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  if (output) {
    await mkdir(output, { recursive: true });
    await dialog.screenshot({ path: join(output, `${name}.png`), animations: "disabled" });
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

for (const [name, languages, dialogName, navLabel, addTable] of [
  ["en", ["en-US"], "Pair pen pals on your phone instead", "Class table", "Add class table"],
  ["zh-Hant", ["zh-Hant"], "請改用手機配對筆友", "課表", "加入課表"],
] as const) {
  test.describe(`pen-pal pairing prompt (${name})`, () => {
    test.use({ systemLanguages: [...languages] });

    test.beforeEach(async ({ page, backendHandler, schoolHandler }) => {
      schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [ownId] });
      const backend = fakeEmptyTigerSync();
      backendHandler.respond = (req, res) => {
        if (req.url !== "/v4/auth/login") return backend(req, res);
        req.resume();
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          ...fakeTigerDuckSession, user: { ...fakeTigerDuckSession.user, student_id: ownId },
        }));
      };
      await expect(await signInToSchool(page, { studentId: ownId })).toHaveCount(0);
      await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device.registered)).toBe(true);
      await page.getByRole("navigation").getByRole("button", { name: navLabel, exact: true }).click();
    });

    test("pen-pal image shows the phone-pairing prompt and no import preview", async ({ page }) => {
      const png = readFileSync(resolve(__dirname, "fixtures/share-codes/penpal.png.base64"), "ascii");
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: addTable }).click(),
      ]);
      await chooser.setFiles({ name: "penpal.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await capturePenpal(page, `penpal-${name}`, dialogName);
      expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual([]);
    });
  });
}
