import { mkdir, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { version } from "../package.json";
import { changeEndpoint, otherBackend, tigerDuckMeta } from "./fixtures/backend-endpoint";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

const deviceId = "8f14e45f-ceea-467a-9575-6a5b1c2d3e4f";
const morning = "2026-12-02T06:00:00+08:00";
// From TigerDuck App 3269d07f, swift/TigerDuckTests/GreetingVectors.json.
const rules = [
  { id: 1, start: "06:00", end: "11:00", weight: 10, weekdays: [], date_from: null, date_to: null, text_zh: "zh1", text_en: "en1" },
  { id: 2, start: "06:00", end: "11:00", weight: 30, weekdays: [1, 2, 3, 4, 5], date_from: null, date_to: null, text_zh: "zh2", text_en: "en2" },
];

test("Home displays the Mac vector's weighted Taipei greeting from the public backend", async ({
  backendOrigin, backendHandler, schoolOrigin,
}, testInfo) => {
  const requests: unknown[] = [];
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", backendOrigin);
    if (url.pathname !== "/v4/app-home") {
      response.writeHead(404).end();
      return;
    }
    requests.push({ method: request.method, query: Object.fromEntries(url.searchParams), auth: request.headers.authorization });
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ greetings: rules, icon_order: [] }));
  };
  await mkdir(desktopProfilePath(testInfo), { recursive: true });
  await writeFile(desktopProfilePath(testInfo, "client-device-id.json"),
    JSON.stringify({ data: deviceId, lastUpdatedAt: new Date(morning).toISOString() }));

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.install({ time: Date.parse(morning) - 1000 });
    await page.clock.pauseAt(morning);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.getByRole("heading", { name: "en2", exact: true })).toBeVisible();
    expect(requests).toContainEqual({
      method: "GET", query: { platform: process.platform === "win32" ? "windows" : "linux", app_version: version }, auth: undefined,
    });
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await page.clock.fastForward(299 * 60_000);
    await expect(greeting).toHaveText("en2");
    await page.clock.fastForward(60_000);
    await expect(greeting).toHaveText("Good morning");
    await page.clock.fastForward(Date.parse("2026-12-05T07:30:00+08:00") - Date.parse("2026-12-02T11:00:00+08:00"));
    await expect(greeting).toHaveText("en1");
  }, testInfo, {
    systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    mainClockStartsAt: Date.parse(morning),
  });
});

test("Home never draws a rule outside ISO weekdays and keeps the other rules", async ({
  backendHandler, desktopOptions,
}, testInfo) => {
  const allDay = { ...rules[0], start: "00:00", end: "00:00" };
  let greetings: unknown[] = [...rules, { ...allDay, id: 3, weight: 100, weekdays: [0, 8], text_en: "Impossible day" }];
  let requests = 0;
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) return response.writeHead(404).end();
    requests += 1;
    return response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ greetings, icon_order: [] }));
  };
  await mkdir(desktopProfilePath(testInfo), { recursive: true });
  await writeFile(desktopProfilePath(testInfo, "client-device-id.json"),
    JSON.stringify({ data: deviceId, lastUpdatedAt: new Date(morning).toISOString() }));

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    // A minute of slack: pauseAt fails if real time has already passed the requested instant.
    await page.clock.install({ time: Date.parse(morning) - 60_000 });
    await page.clock.pauseAt(morning);
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(greeting).toHaveText("en2");

    // A weekday that is not a whole number still rejects the whole answer and keeps the previous copy.
    greetings = [{ ...allDay, text_en: "Replacement" }, { ...allDay, id: 4, weekdays: [1.5] }];
    const before = requests;
    await page.evaluate(() => window.tigerDuck.refreshHomeGreeting());
    expect(requests).toBeGreaterThan(before);
    // Still inside 06:00-11:00: the previous copy ("en2") is kept and "Replacement" never appears.
    await page.clock.fastForward(299 * 60_000);
    await expect(greeting).toHaveText("en2");
    await page.clock.fastForward(60_000);
    await expect(greeting).toHaveText("Good morning");
  }, testInfo, { ...desktopOptions, systemLanguages: ["en-US"], mainClockStartsAt: Date.parse(morning) });
});

test("Ctrl+R on Home revalidates the greeting and displays the new text", async ({
  backendHandler, schoolHandler, desktopOptions,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Distributed Systems");
  let text = "Morning Alpha";
  let etag = '"home-v1"';
  const initialReply = Promise.withResolvers<void>();
  const requests: { method: string | undefined; validator: string | undefined }[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) return response.writeHead(404).end();
    const validator = request.headers["if-none-match"];
    requests.push({ method: request.method, validator });
    await initialReply.promise;
    if (validator === etag) return response.writeHead(304).end();
    return response.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify({
      greetings: [{ ...rules[0], start: "00:00", end: "00:00", text_en: text }],
      icon_order: [],
    }));
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    // A parallel Electron window can return native focus at any time. Disconnect that trigger
    // in this app instance before releasing the initial fetch, which coalesces focus refreshes.
    await desktop.evaluate(({ app }) => { app.removeAllListeners("browser-window-focus"); });
    initialReply.resolve();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(greeting).toHaveText("Morning Alpha");
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();

    const start = requests.length;
    text = "Morning Beta";
    etag = '"home-v2"';
    await page.keyboard.press("Control+R");
    await expect(greeting).toHaveText("Morning Beta");
    await expect(greeting).toBeVisible();
    expect(requests.slice(start)).toEqual([{ method: "GET", validator: '"home-v1"' }]);
  }, testInfo, { ...desktopOptions, systemLanguages: ["en-US"] });
});

test("Home falls back to the built-in greeting when a rule has an empty end date", async ({
  backendHandler, desktopOptions,
}, testInfo) => {
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) return response.writeHead(404).end();
    return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      greetings: [
        { ...rules[0], start: "05:00", end: "06:00", text_en: "Early greeting" },
        { ...rules[1], date_to: "", text_en: "Invalid end date greeting" },
      ],
      icon_order: [],
    }));
  };

  const beforeMorning = Date.parse(morning) - 60_000;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.install({ time: beforeMorning - 1000 });
    await page.clock.pauseAt(beforeMorning);
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(greeting).toHaveText("Early greeting");

    await page.clock.fastForward(60_000);
    await expect(greeting).toHaveText("Good morning");
  }, testInfo, { ...desktopOptions, systemLanguages: ["en-US"], mainClockStartsAt: beforeMorning });
});

test("changing the app language updates the greeting and uses built-in text when needed", async ({
  backendHandler, backendOrigin, schoolOrigin,
}, testInfo) => {
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      greetings: [
        { ...rules[0], end: "07:00" },
        { ...rules[1], start: "07:00", text_zh: "" },
      ],
      icon_order: [],
    }));
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    await page.clock.install({ time: "2026-12-02T06:58:59+08:00" });
    await page.clock.pauseAt("2026-12-02T06:59:00+08:00");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(greeting).toHaveText("en1");
    const settings = await openSettings(desktop, page);
    const language = settings.getByRole("combobox", { name: /Language/ });
    await language.selectOption("zh-Hant");
    await expect(greeting).toHaveText("zh1");
    await language.selectOption("ja");
    await expect(greeting).toHaveText("おはよう");
    await language.selectOption("zh-Hant");
    await expect(greeting).toHaveText("zh1");
    await page.clock.fastForward(60_000);
    await expect(greeting).toHaveText("早安");
  }, testInfo, {
    systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    mainClockStartsAt: Date.parse(morning),
  });
});

test("a Friday greeting stays across Taipei midnight and ends on the minute", async ({
  backendHandler, backendOrigin, schoolOrigin,
}, testInfo) => {
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      greetings: [{
        id: 4, start: "22:00", end: "02:00", weight: 5, weekdays: [5],
        date_from: "2026-12-04", date_to: "2026-12-04", text_zh: "zh4", text_en: "en4",
      }],
      icon_order: [],
    }));
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    await page.clock.install({ time: "2026-12-04T23:58:59+08:00" });
    await page.clock.pauseAt("2026-12-04T23:59:00+08:00");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(greeting).toHaveText("en4");

    await page.clock.fastForward(60_000);
    await expect(greeting).toHaveText("en4");
    await page.clock.fastForward(119 * 60_000);
    await expect(greeting).toHaveText("en4");
    await page.clock.fastForward(60_000);
    await expect(greeting).toHaveText("Good evening");
  }, testInfo, {
    systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    mainClockStartsAt: Date.parse("2026-12-04T23:59:00+08:00"),
  });
});

test("Home keeps a revalidated greeting offline until seven days after the 304", async ({
  backendHandler, backendOrigin, schoolOrigin,
}, testInfo) => {
  test.slow();
  const etag = '"home-v1"';
  const requests: Array<{ mode: string; validator: string | undefined }> = [];
  let mode = "online";
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) {
      response.writeHead(404).end();
      return;
    }
    requests.push({ mode, validator: request.headers["if-none-match"] });
    if (mode === "offline") {
      response.destroy();
    } else if (mode === "unchanged") {
      response.writeHead(304).end();
    } else {
      response.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify({
        greetings: [{ ...rules[0], start: "00:00", end: "00:00" }],
        icon_order: [],
      }));
    }
  };

  const times = [morning, "2026-12-03T06:00:00+08:00", "2026-12-10T05:59:00+08:00"];
  for (const [index, time] of times.entries()) {
    mode = ["online", "unchanged", "offline"][index];
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await skipStartupLogin(page, "Skip for now");
      const now = Date.parse(time);
      await page.clock.install({ time: now - 1000 });
      await page.clock.pauseAt(now);
      await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
      const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
      await expect(greeting).toHaveText("en1");
      await expect.poll(() => requests).toContainEqual({ mode, validator: index === 0 ? undefined : etag });
      if (mode === "offline") {
        await page.clock.fastForward(60_000);
        await expect(greeting).toHaveText("Good morning");
      }
    }, testInfo, {
      systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin },
      mainClockStartsAt: Date.parse(time),
    });
  }
});

test("Home rejects missing translations without replacing or renewing the last valid greeting", async ({
  backendHandler, desktopOptions,
}, testInfo) => {
  const day = 24 * 60 * 60_000;
  const original = { ...rules[0], start: "00:00", end: "00:00", text_en: "Original greeting" };
  let rule: { text_en?: string; text_zh?: string } = original;
  let etag = '"original"';
  const requests: { etag: string; validator: string | undefined }[] = [];
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) return response.writeHead(404).end();
    requests.push({ etag, validator: request.headers["if-none-match"] });
    return response.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify({
      greetings: [rule],
      icon_order: [],
    }));
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.install({ time: Date.parse(morning) - 1000 });
    await page.clock.pauseAt(morning);
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    const refreshGreeting = () => page.evaluate(() => window.tigerDuck.refreshHomeGreeting());
    await expect(greeting).toHaveText("Original greeting");

    await advanceMainClock(desktop, day);
    await page.clock.fastForward(day);
    etag = '"missing-english"';
    rule = { ...original, text_en: undefined, text_zh: "Replacement greeting" };
    await refreshGreeting();
    expect(requests).toContainEqual({ etag, validator: '"original"' });
    await expect(greeting).toHaveText("Original greeting");

    await advanceMainClock(desktop, 6 * day);
    await page.clock.fastForward(6 * day);
    await expect(greeting).toHaveText("Good morning");

    etag = '"missing-chinese"';
    rule = { ...original, text_en: "Incomplete greeting", text_zh: undefined };
    await refreshGreeting();
    expect(requests).toContainEqual({ etag, validator: '"original"' });
    await expect(greeting).toHaveText("Good morning");

    etag = '"empty-english"';
    rule = { ...original, text_en: "" };
    await refreshGreeting();
    expect(requests).toContainEqual({ etag, validator: '"original"' });
    await expect(greeting).toHaveText("Good morning");

    etag = '"recovered"';
    rule = { ...original, text_en: "Recovered greeting" };
    await refreshGreeting();
    expect(requests).toContainEqual({ etag, validator: '"empty-english"' });
    await expect(greeting).toHaveText("Recovered greeting");
  }, testInfo, { ...desktopOptions, systemLanguages: ["en-US"], mainClockStartsAt: Date.parse(morning) });
});

test("changing the backend clears the old greeting and fetches from the new endpoint", async ({
  backendHandler, backendOrigin, schoolOrigin,
}, testInfo) => {
  let previousRequest: ServerResponse | undefined;
  let holdOldReply = false;
  const reply = (response: ServerResponse, text: string, etag: string) => {
    response.writeHead(200, { "Content-Type": "application/json", ETag: etag }).end(JSON.stringify({
      greetings: [{ ...rules[0], text_en: text }],
      icon_order: [],
    }));
  };
  backendHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/v4/app-home?")) {
      response.writeHead(404).end();
    } else if (holdOldReply) {
      previousRequest = response;
    } else {
      reply(response, "Old endpoint greeting", '"old"');
    }
  };
  let newRequest: ServerResponse | undefined;
  await using other = await otherBackend((request, response) => {
    if (request.url?.startsWith("/v4/app-home?")) newRequest = response;
    else tigerDuckMeta(request, response);
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.setFixedTime(morning);
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    const greeting = page.getByRole("main").getByRole("heading", { level: 2 }).first();
    await expect(greeting).toHaveText("Old endpoint greeting");
    holdOldReply = true;
    const settings = await openSettings(desktop, page, "other");
    await expect.poll(() => Boolean(previousRequest)).toBe(true);
    const change = await changeEndpoint(settings, `${other.origin}/v4`);
    await expect(change.getByRole("status")).toHaveText("Saved.");
    await expect(greeting).toHaveText("Good morning");
    await expect.poll(() => Boolean(newRequest)).toBe(true);
    expect(other.requests.find(({ path }) => path === "/v4/app-home")?.headers["if-none-match"]).toBeUndefined();
    if (previousRequest && !previousRequest.destroyed) reply(previousRequest, "Late old greeting", '"old"');
    if (newRequest) reply(newRequest, "New endpoint greeting", '"new"');
    await expect(greeting).toHaveText("New endpoint greeting");
  }, testInfo, {
    systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    mainClockStartsAt: Date.parse(morning), testKeystore: "available",
  });
});
