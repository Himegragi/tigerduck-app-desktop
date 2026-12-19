import type { ElectronApplication, Locator, Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { expect, showBulletins, signInAndShowBulletins, test } from "./fixtures/bulletins";

test.use({ systemLanguages: ["zh-TW"] });

/** Playwright pins pages to a light appearance; this lets a window show the app's own. */
async function showAppAppearance(window: Page) {
  await window.emulateMedia({ colorScheme: null });
  return window;
}

async function openAppearanceSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await showAppAppearance(await opened);
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "外觀" }).click();
  return settings;
}

/** Picks the app's colour theme, so the test does not depend on the system appearance. */
async function chooseColorTheme(settings: Page, theme: "亮色模式" | "暗色模式") {
  await settings.getByRole("combobox", { name: "顏色主題" }).selectOption({ label: theme });
}

function accentSection(settings: Page) {
  return settings.getByRole("region", { name: "主題色" });
}

/** The page the main window shows, highlighted in the sidebar with the accent. */
function selectedPage(page: Page) {
  return page.getByRole("navigation", { name: "TigerDuck" }).locator("[aria-current=page]");
}

test("主題色預設為藍色，預設色依 Mac 版順序排列，最後是自訂漸層", async ({ desktop, page }) => {
  await showAppAppearance(page);
  await skipStartupLogin(page);
  const settings = await openAppearanceSettings(desktop, page);
  await chooseColorTheme(settings, "亮色模式");

  const swatches = accentSection(settings).getByRole("button");
  await expect(swatches).toHaveCount(8);
  const names = await swatches.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(names).toEqual(["藍", "紫", "粉", "紅", "橘", "綠", "青", "自訂漸層"]);
  await expect(accentSection(settings).getByRole("button", { name: "藍" })).toHaveAttribute("aria-pressed", "true");
  await expect(accentSection(settings).getByRole("button", { name: "自訂漸層" })).toHaveAttribute("aria-pressed", "false");

  // Mac's default accent, #007AFF, already reads on the light window.
  await expect(selectedPage(page)).toHaveCSS("color", "rgb(0, 122, 255)");
  await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", "rgb(0, 122, 255)");
});

async function firstWindow(desktop: ElectronApplication) {
  const page = await desktop.firstWindow();
  await page.waitForLoadState();
  return showAppAppearance(page);
}

test("選預設色後主視窗與設定視窗一起換色，重開 App 後保留", async ({ systemLanguages }, testInfo) => {
  const purple = "rgb(175, 82, 222)";
  await withDesktop(async (desktop) => {
    const page = await firstWindow(desktop);
    await skipStartupLogin(page);
    const settings = await openAppearanceSettings(desktop, page);
    await chooseColorTheme(settings, "亮色模式");
    await accentSection(settings).getByRole("button", { name: "紫" }).click();

    await expect(accentSection(settings).getByRole("button", { name: "紫" })).toHaveAttribute("aria-pressed", "true");
    await expect(accentSection(settings).getByRole("button", { name: "藍" })).toHaveAttribute("aria-pressed", "false");
    await expect(selectedPage(page)).toHaveCSS("color", purple);
    await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", purple);
  }, testInfo, { systemLanguages });

  await withDesktop(async (desktop) => {
    const page = await firstWindow(desktop);
    // The first screen after a relaunch already shows the saved accent.
    await expect(page.getByRole("button", { name: "登入", exact: true })).toHaveCSS("color", purple);
    await skipStartupLogin(page);
    await expect(selectedPage(page)).toHaveCSS("color", purple);
    const settings = await openAppearanceSettings(desktop, page);
    await expect(accentSection(settings).getByRole("button", { name: "紫" })).toHaveAttribute("aria-pressed", "true");
    await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", purple);
  }, testInfo, { systemLanguages });
});

const unreadBulletin = { id: 105, title: "生活助學金申請", title_clean: null, canonical_org: "student_affairs", posted_at: null, summary: null };

function serveOneUnreadBulletin(backendHandler: { respond: RequestListener }) {
  backendHandler.respond = (request, response) => {
    if (request.url?.split("?")[0] === "/v4/bulletins") {
      response.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ items: [unreadBulletin], next_cursor: null }));
    } else {
      response.writeHead(404).end();
    }
  };
}

/** The fill of the dot that marks an unread announcement, which Mac fills with the accent. */
async function unreadDotFill(page: Page) {
  const title = page.locator(".bulletin-row[data-unread] > strong").first();
  await expect(title).toBeVisible();
  return title.evaluate((element) => getComputedStyle(element, "::before").backgroundImage);
}

function customEditor(settings: Page) {
  return settings.getByRole("dialog", { name: "自訂漸層" });
}

function stopHexes(editor: Locator) {
  return editor.getByRole("listitem");
}

test("自訂漸層：新增顏色、改顏色與方向後套用，兩個視窗一起換成漸層，重開 App 後保留", async (
  { systemLanguages, bulletinHandler, backendOrigin, schoolOrigin }, testInfo,
) => {
  serveOneUnreadBulletin(bulletinHandler);
  const options = { systemLanguages, testKeystore: "available" as const, testEndpoints: { backend: backendOrigin, school: schoolOrigin } };
  const gradient = "linear-gradient(to right, rgb(0, 122, 255), rgb(255, 45, 85))";

  await withDesktop(async (desktop) => {
    const page = await firstWindow(desktop);
    await signInAndShowBulletins(page);
    const settings = await openAppearanceSettings(desktop, page);
    await chooseColorTheme(settings, "亮色模式");
    await accentSection(settings).getByRole("button", { name: "自訂漸層" }).click();

    const editor = customEditor(settings);
    await expect(editor.getByLabel("顏色 1", { exact: true })).toHaveValue("#007aff");
    await expect(stopHexes(editor)).toHaveText(["#007AFF"]);
    await expect(editor.getByRole("button", { name: "線性" })).toHaveCount(0);
    await expect(editor.getByRole("button", { name: /^移除/ })).toHaveCount(0);

    await editor.getByRole("button", { name: "新增" }).click();
    // Mac adds the first preset the gradient does not use yet.
    await expect(stopHexes(editor)).toHaveText(["#007AFF", "#AF52DE"]);
    await expect(editor.getByRole("status")).toHaveText("2 個顏色");
    await expect(editor.getByRole("button", { name: "線性" })).toHaveAttribute("aria-pressed", "true");
    await expect(editor.getByRole("button", { name: /^由/ })).toHaveCount(8);
    await expect(editor.getByRole("button", { name: "由左上到右下" })).toHaveAttribute("aria-pressed", "true");

    await editor.getByLabel("顏色 2", { exact: true }).fill("#ff2d55");
    await expect(stopHexes(editor)).toHaveText(["#007AFF", "#FF2D55"]);
    await editor.getByRole("button", { name: "由左到右" }).click();
    await expect(editor.getByRole("button", { name: "由左到右" })).toHaveAttribute("aria-pressed", "true");
    await editor.getByRole("button", { name: "套用" }).click();

    await expect(editor).toBeHidden();
    await expect(accentSection(settings).getByRole("button", { name: "自訂漸層" })).toHaveAttribute("aria-pressed", "true");
    await expect(accentSection(settings).getByRole("button", { name: "藍" })).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => unreadDotFill(page)).toBe(gradient);
    // Text and outlines take the gradient's first colour.
    await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", "rgb(0, 122, 255)");
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await firstWindow(desktop);
    await showBulletins(page);
    await expect.poll(() => unreadDotFill(page)).toBe(gradient);
    const settings = await openAppearanceSettings(desktop, page);
    await accentSection(settings).getByRole("button", { name: "自訂漸層" }).click();
    await expect(stopHexes(customEditor(settings))).toHaveText(["#007AFF", "#FF2D55"]);
    await expect(customEditor(settings).getByRole("button", { name: "由左到右" })).toHaveAttribute("aria-pressed", "true");
  }, testInfo, options);
});

test("自訂漸層按取消或 Esc 不會改變主題色", async ({ desktop, page }) => {
  await showAppAppearance(page);
  await skipStartupLogin(page);
  const settings = await openAppearanceSettings(desktop, page);
  const custom = accentSection(settings).getByRole("button", { name: "自訂漸層" });

  await custom.click();
  await customEditor(settings).getByRole("button", { name: "新增" }).click();
  await customEditor(settings).getByRole("button", { name: "取消" }).click();
  await expect(customEditor(settings)).toBeHidden();

  await custom.click();
  await expect(stopHexes(customEditor(settings))).toHaveText(["#007AFF"]);
  await customEditor(settings).getByLabel("顏色 1", { exact: true }).fill("#ff2d55");
  await settings.keyboard.press("Escape");
  await expect(customEditor(settings)).toBeHidden();

  await expect(accentSection(settings).getByRole("button", { name: "藍" })).toHaveAttribute("aria-pressed", "true");
  await custom.click();
  await expect(stopHexes(customEditor(settings))).toHaveText(["#007AFF"]);
});

test("自訂漸層最多五個顏色，可移除、拖曳排序與換樣式", { tag: "@mouse-drag" }, async ({ desktop, page }) => {
  await showAppAppearance(page);
  await skipStartupLogin(page);
  const settings = await openAppearanceSettings(desktop, page);
  await accentSection(settings).getByRole("button", { name: "自訂漸層" }).click();
  const editor = customEditor(settings);
  const add = editor.getByRole("button", { name: "新增" });

  for (let count = 2; count <= 5; count += 1) await add.click();
  await expect(stopHexes(editor)).toHaveText(["#007AFF", "#AF52DE", "#FF2D55", "#FF3B30", "#FF9500"]);
  await expect(editor.getByRole("status")).toHaveText("5 個顏色");
  await expect(add).toHaveCount(0);

  await editor.getByRole("button", { name: "移除, 顏色 2" }).click();
  await expect(stopHexes(editor)).toHaveText(["#007AFF", "#FF2D55", "#FF3B30", "#FF9500"]);
  await expect(editor.getByRole("status")).toHaveText("4 個顏色");
  await expect(add).toBeVisible();

  await stopHexes(editor).nth(3).dragTo(stopHexes(editor).nth(0));
  await expect(stopHexes(editor)).toHaveText(["#FF9500", "#007AFF", "#FF2D55", "#FF3B30"]);

  // Only a linear gradient has a direction.
  await editor.getByRole("button", { name: "環形" }).click();
  await expect(editor.getByRole("button", { name: "環形" })).toHaveAttribute("aria-pressed", "true");
  await expect(editor.getByRole("button", { name: /^由/ })).toHaveCount(0);

  for (let count = 3; count >= 1; count -= 1) await editor.getByRole("button", { name: /^移除/ }).first().click();
  await expect(stopHexes(editor)).toHaveText(["#FF3B30"]);
  // A single colour is no gradient: it has no style and cannot be removed.
  await expect(editor.getByRole("button", { name: "環形" })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: /^移除/ })).toHaveCount(0);
  await editor.getByRole("button", { name: "套用" }).click();
  // Red is a preset again, so its swatch shows it is chosen.
  await expect(accentSection(settings).getByRole("button", { name: "紅" })).toHaveAttribute("aria-pressed", "true");
  await expect(accentSection(settings).getByRole("button", { name: "自訂漸層" })).toHaveAttribute("aria-pressed", "false");
});

/** WCAG contrast of two computed CSS colours, `rgb(r, g, b)`. */
function contrastRatio(first: string, second: string) {
  const luminance = (color: string) => {
    const [red, green, blue] = (color.match(/\d+/g) ?? []).slice(0, 3).map((channel) => {
      const value = Number(channel) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [a, b] = [luminance(first), luminance(second)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The lowest contrast of an accent-coloured element against its own and the window's background. */
async function accentContrast(element: Locator) {
  const { color, background, page } = await element.evaluate((node) => ({
    color: getComputedStyle(node).color,
    background: getComputedStyle(node).backgroundColor,
    page: getComputedStyle(document.documentElement).backgroundColor,
  }));
  return Math.min(contrastRatio(color, background), contrastRatio(color, page));
}

for (const theme of ["亮色模式", "暗色模式"] as const) {
  test(`${theme}下，很淺或很深的自訂顏色在兩個視窗都清楚可讀`, async ({ desktop, page }) => {
    await showAppAppearance(page);
    await skipStartupLogin(page);
    const settings = await openAppearanceSettings(desktop, page);
    await chooseColorTheme(settings, theme);

    // A pale yellow cannot be read on white, and a deep navy cannot be read on the dark window.
    for (const custom of ["#fff4a8", "#14145a"]) {
      await accentSection(settings).getByRole("button", { name: "自訂漸層" }).click();
      await customEditor(settings).getByLabel("顏色 1", { exact: true }).fill(custom);
      await customEditor(settings).getByRole("button", { name: "套用" }).click();
      await expect(customEditor(settings)).toBeHidden();
      await expect(accentSection(settings).getByRole("button", { name: "自訂漸層" })).toHaveAttribute("aria-pressed", "true");

      await expect.poll(() => accentContrast(selectedPage(page))).toBeGreaterThanOrEqual(3);
      await expect.poll(() => accentContrast(settings.getByRole("tab", { name: "外觀" }))).toBeGreaterThanOrEqual(3);
    }
  });
}
