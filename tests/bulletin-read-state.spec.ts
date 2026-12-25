import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { TestInfo } from "@playwright/test";
import { fakeStudentId } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { BulletinReadState } from "../src/main/bulletin-read-state";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, showBulletins, signInAndShowBulletins, test } from "./fixtures/bulletins";

test.use({ systemLanguages: ["zh-TW"] });

const metadata = { title_clean: null, canonical_org: "student_affairs", posted_at: null, summary: null };
const grant = { ...metadata, id: 105, title: "生活助學金申請" };
const courses = { ...metadata, id: 104, title: "選課日程" };
const next = { ...metadata, id: 103, title: "校園講座" };

async function historyFile(testInfo: TestInfo, origin: string) {
  const owner = createHash("sha256").update(JSON.stringify([origin + "/", fakeStudentId])).digest("hex");
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "bulletin-history");
  await mkdir(directory, { recursive: true });
  return desktopProfilePath(testInfo, "feature-cache", "personal", "bulletin-history", owner + ".json");
}

test.beforeEach(({ bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
    switch (request.url?.split("?")[0]) {
      case "/v4/bulletins":
        response.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ items: [grant, courses], next_cursor: null }));
        break;
      case "/v4/bulletins/105":
        response.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({
            ...grant, body_clean: "請在截止前繳交申請表。", body_md: null, raw_publisher: null, source_url: "",
          }));
        break;
      default:
        response.writeHead(404).end();
    }
  };
});

test("a busy read-state file keeps saved IDs and merges session changes when readable", async ({ desktop, page, backendOrigin }, testInfo) => {
  await expect(await signInToSchool(page)).toHaveCount(0);
  const file = await historyFile(testInfo, backendOrigin);
  await writeFile(file, JSON.stringify([300, 200, 100]));
  await desktop.evaluate((_electron, file) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    let failures = 2;
    fs.readFile = ((path: Parameters<typeof read>[0], ...args: unknown[]) => path === file && failures-- > 0
      ? Promise.reject(Object.assign(new Error("File is busy"), { code: "EBUSY" }))
      : Reflect.apply(read, fs, [path, ...args])) as typeof read;
  }, file);

  await expect(page.evaluate(() => window.tigerDuck.setBulletinsRead([400], true))).resolves.toEqual([400]);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual([300, 200, 100]);
  await expect(page.evaluate(() => window.tigerDuck.setBulletinsRead([200], false))).resolves.toEqual([400]);
  await expect(page.evaluate(() => window.tigerDuck.getReadBulletinIds())).resolves.toEqual([400, 300, 100]);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual([400, 300, 100]);
});

test("evicted session read IDs stay evicted when a busy file recovers", async ({ desktop, page, backendOrigin }, testInfo) => {
  await expect(await signInToSchool(page)).toHaveCount(0);
  const file = await historyFile(testInfo, backendOrigin);
  await writeFile(file, "[1]");
  await desktop.evaluate((_electron, file) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    let failures = 3;
    fs.readFile = ((path: Parameters<typeof read>[0], ...args: unknown[]) => path === file && failures-- > 0
      ? Promise.reject(Object.assign(new Error("File is busy"), { code: "EBUSY" }))
      : Reflect.apply(read, fs, [path, ...args])) as typeof read;
  }, file);

  const retained = Array.from({ length: 1000 }, (_, index) => 1001 - index);
  await expect(page.evaluate((ids) => window.tigerDuck.setBulletinsRead(ids, true), [...retained, 1]))
    .resolves.toEqual(retained);
  const remaining = retained.slice(1);
  await expect(page.evaluate(() => window.tigerDuck.setBulletinsRead([1001], false))).resolves.toEqual(remaining);
  await expect(page.evaluate(() => window.tigerDuck.getReadBulletinIds())).resolves.toEqual(remaining);
  await expect(page.evaluate(() => window.tigerDuck.getReadBulletinIds())).resolves.toEqual(remaining);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual(remaining);
});

test("repeated marks of one bulletin keep pending recovery work bounded", async () => {
  const file = test.info().outputPath("bulletin-read-ids.json");
  await mkdir(file, { recursive: true });
  const state = new BulletinReadState(file);

  for (let click = 0; click < 10; click++) {
    await state.setRead([1001], true);
    await state.setRead([1001], true);
    await state.setRead([1001], false);
  }
  expect(Reflect.get(state, "pendingReadChanges")).toHaveLength(1);

  await rmdir(file);
  const stored = Array.from({ length: 1000 }, (_, index) => 1000 - index);
  await writeFile(file, JSON.stringify(stored));
  // The first mark evicts ID 1 even though ID 1001 ends up unread.
  await expect(state.getReadIds()).resolves.toEqual(stored.slice(0, -1));
});

for (const [name, sequence] of [
  ["another bulletin", [[5, true], [5, false], [6, true]]],
  ["the same bulletin", [[5, true], [5, false], [5, true]]],
] as const) {
  test(`a mark of ${name} after an unmark recovers like a readable file`, async () => {
    const stored = [100];
    const readableFile = test.info().outputPath("readable.json");
    await writeFile(readableFile, JSON.stringify(stored));
    const readable = new BulletinReadState(readableFile);
    const lockedFile = test.info().outputPath("locked.json");
    await mkdir(lockedFile, { recursive: true });
    const locked = new BulletinReadState(lockedFile);

    for (const [id, isRead] of sequence) {
      await readable.setRead([id], isRead);
      await locked.setRead([id], isRead);
    }
    await rmdir(lockedFile);
    await writeFile(lockedFile, JSON.stringify(stored));
    await expect(locked.getReadIds()).resolves.toEqual(await readable.getReadIds());
  });
}

test("refresh rereads previously saved bulletin IDs after the file becomes readable", async ({
  desktop, page, backendOrigin,
}, testInfo) => {
  const file = await historyFile(testInfo, backendOrigin);
  await writeFile(file, JSON.stringify([grant.id]));
  await desktop.evaluate((_electron, file) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    fs.readFile = ((path: Parameters<typeof read>[0], ...args: unknown[]) => {
      if (path !== file) return Reflect.apply(read, fs, [path, ...args]);
      fs.readFile = read;
      return Promise.reject(Object.assign(new Error("File is busy"), { code: "EBUSY" }));
    }) as typeof read;
  }, file);

  await signInAndShowBulletins(page);
  const unreadOnly = page.getByRole("checkbox", { name: "只看未讀" });
  await unreadOnly.check();
  const grantRow = page.getByRole("button", { name: grant.title });
  await expect(grantRow).toHaveAccessibleDescription("未讀");
  await page.getByRole("button", { name: "重新整理", exact: true }).click();
  await expect(grantRow).toBeHidden({ timeout: 1500 });
  await expect(page.getByRole("button", { name: courses.title })).toBeVisible();
  await unreadOnly.uncheck();
  await expect(grantRow).toHaveAccessibleDescription("");
});

test("開啟公告內容會將該則公告標為已讀", async ({ page }) => {
  await signInAndShowBulletins(page);
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await expect(row).toHaveAccessibleDescription("未讀");

  await row.click();
  await expect(page.getByRole("article")).toContainText("請在截止前繳交申請表。");
  await expect(row).toHaveAccessibleDescription("");
  await expect(page.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");
});

test("可逐則切換公告的已讀狀態", async ({ page }) => {
  await signInAndShowBulletins(page);
  const item = page.getByRole("listitem").filter({ hasText: "生活助學金申請" });
  const row = item.getByRole("button", { name: /生活助學金申請/ });
  await item.getByRole("button", { name: "標示為已讀" }).click({ timeout: 3000 });
  await expect(row).toHaveAccessibleDescription("");
  await expect(page.getByText("請選擇一則公告")).toBeVisible();
  await expect(page.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");

  await item.getByRole("button", { name: "標示為未讀" }).click();
  await expect(row).toHaveAccessibleDescription("未讀");
});

test("已讀狀態無法儲存時仍可在本次使用期間標示已讀", async ({ page, backendOrigin }, testInfo) => {
  await mkdir(await historyFile(testInfo, backendOrigin));
  await signInAndShowBulletins(page);
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await expect(row).toHaveAccessibleDescription("未讀");
  await row.click();
  await expect(row).toHaveAccessibleDescription("");
  await expect(page.getByRole("region", { name: "公告", exact: true }).getByRole("alert")).toHaveCount(0);
});

test("只看未讀會隱藏已讀公告並保留開啟的內容", async ({ page }) => {
  await signInAndShowBulletins(page);
  const unreadOnly = page.getByRole("checkbox", { name: "只看未讀" });
  await expect(unreadOnly).toBeEnabled({ timeout: 3000 });
  await unreadOnly.check();

  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await row.click();
  await expect(page.getByRole("article")).toContainText("請在截止前繳交申請表。");
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("button", { name: /選課日程/ })).toBeVisible();

  await unreadOnly.uncheck();
  await expect(row).toHaveAccessibleDescription("");
});

test("一併標為已讀只影響列表目前顯示的公告", async ({ bulletinHandler, page }) => {
  bulletinHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/v4/bulletins/taxonomy") {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        orgs: [{ id: "academic_affairs", label: "教務處" }, { id: "student_affairs", label: "學務處" }],
        tags: [],
      }));
      return;
    }
    if (url.pathname !== "/v4/bulletins") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(url.searchParams.has("cursor")
        ? { items: [{ ...next, canonical_org: "academic_affairs" }], next_cursor: null }
        : { items: [grant, courses], next_cursor: 104 }));
  };

  await signInAndShowBulletins(page);
  await page.getByRole("checkbox", { name: "只看未讀" }).check();
  await page.getByRole("button", { name: /校園講座/ }).waitFor();
  await page.getByText("處室", { exact: true }).click();
  await page.getByRole("checkbox", { name: "學務處" }).check();
  const markAll = page.getByRole("button", { name: "全部已讀" });
  await markAll.click({ timeout: 3000 });
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(markAll).toBeDisabled();

  await page.getByRole("button", { name: "清除選取 (1)" }).click();
  await expect(page.getByRole("button", { name: /校園講座/ })).toHaveAccessibleDescription("未讀");
  await expect(page.getByRole("listitem")).toHaveCount(1);
});

test("重開桌面版後仍保留公告的已讀狀態", async ({ servers }, testInfo) => {
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInAndShowBulletins(page);
    await page.getByRole("button", { name: "全部已讀" }).click();
    const courseItem = page.getByRole("listitem").filter({ hasText: "選課日程" });
    await courseItem.getByRole("button", { name: "標示為未讀" }).click();
    await expect(courseItem.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");
  }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: servers, testKeystore: "available" });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await showBulletins(page);
    const grantRow = page.getByRole("button", { name: /生活助學金申請/ });
    await expect(grantRow).toHaveAccessibleDescription("");
    await expect(page.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");
    await page.getByRole("checkbox", { name: "只看未讀" }).check();
    await expect(grantRow).toHaveCount(0);
  }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: servers, testKeystore: "available" });
});
