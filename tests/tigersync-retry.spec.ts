import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { withDesktop } from "./fixtures/electron";
import { advanceMainClock, mainClockWaits } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

// The next try the app makes by itself, and a sync without a TigerDuck session, as on Mac.

test.use({ systemLanguages: ["en-US"] });

const startsAt = Date.parse("2027-03-01T09:00:00+08:00");
const second = 1000;
const minute = 60 * second;

function fakeBackend() {
  const state: { failure?: number } = {};
  const tigerSync = fakeEmptyTigerSync(state);
  const backend = {
    state,
    refusesLogin: false,
    logins: 0,
    syncRequests: 0,
    respond: ((request, response) => {
      if (request.url === "/v4/auth/login") {
        backend.logins += 1;
        if (backend.refusesLogin) {
          request.resume();
          return response.writeHead(503, { "content-type": "application/json" }).end("{}");
        }
      } else if (request.url?.startsWith("/v4/sync") || request.url?.startsWith("/v4/devices")) {
        backend.syncRequests += 1;
      }
      return tigerSync(request, response);
    }) as RequestListener,
  };
  return backend;
}

/**
 * Waits out the reads Home started at sign-in. Each asks for a pass when it ends, and one still running
 * would take the place of the app's own next try.
 */
const launchReadsDone = (page: Page) => page.evaluate(async () => {
  await Promise.all([window.tigerDuck.refreshAssignments(), window.tigerDuck.refreshTimetable()]);
});

test("a failed sync is tried again after 2, then 4, then at most 5 minutes, and a success resets that", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const backend = fakeBackend();
  backendHandler.respond = backend.respond;
  schoolHandler.respond = fakeSchoolLogin();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const state = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
    await expect.poll(async () => (await state()).state).toBe("ok");

    /** Requests the app made by itself once `time` had passed. */
    const triedAfter = async (time: number) => {
      const before = backend.syncRequests;
      await advanceMainClock(desktop, time);
      await delay(700);
      return backend.syncRequests > before;
    };
    const settled = () => expect.poll(async () => (await state()).syncing).toBe(false);

    // A pass still running takes the next try's place, so each wait starts once none is.
    await settled();
    backend.state.failure = 400;
    expect(await triedAfter(minute)).toBe(true);
    await expect.poll(async () => (await state()).state).toBe("failed");
    for (const wait of [2 * minute, 4 * minute, 5 * minute, 5 * minute]) {
      await settled();
      expect(await triedAfter(wait - 10 * second)).toBe(false);
      expect(await triedAfter(10 * second)).toBe(true);
    }

    // A try asked for by the student does not wait, and its success brings back the usual interval.
    await settled();
    backend.state.failure = undefined;
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await expect.poll(async () => (await state()).state).toBe("ok");
    await settled();
    expect(await triedAfter(minute)).toBe(true);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: startsAt });
});

test("a failed sync the student asks for during a wait neither moves nor lengthens the app's next try", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const backend = fakeBackend();
  backendHandler.respond = backend.respond;
  schoolHandler.respond = fakeSchoolLogin();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const state = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
    await launchReadsDone(page);
    await expect.poll(state).toMatchObject({ state: "ok", syncing: false });

    backend.state.failure = 400;
    await advanceMainClock(desktop, minute);
    await expect.poll(state).toMatchObject({ state: "failed", syncing: false });
    await expect.poll(() => mainClockWaits(desktop)).toContain(2 * minute);

    // Like Mac, where only the revision poller's own failures lengthen its wait.
    await advanceMainClock(desktop, minute);
    for (let refresh = 0; refresh < 2; refresh++) {
      const before = backend.syncRequests;
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      expect(backend.syncRequests).toBeGreaterThan(before);
      expect(await state()).toMatchObject({ state: "failed", syncing: false });
      const waits = await mainClockWaits(desktop);
      expect(waits).toContain(minute);
      expect(waits).not.toContain(4 * minute);
      expect(waits).not.toContain(5 * minute);
    }

    // The app's own try at the end of the wait fails too, and that one lengthens the next.
    const before = backend.syncRequests;
    await advanceMainClock(desktop, minute);
    await expect.poll(() => backend.syncRequests).toBeGreaterThan(before);
    await expect.poll(() => mainClockWaits(desktop)).toContain(4 * minute);

    backend.state.failure = undefined;
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await expect.poll(state).toMatchObject({ state: "ok", syncing: false });
    expect(await mainClockWaits(desktop)).toContain(minute);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: startsAt });
});

test("a change made while a failing sync runs is sent right after it, and the two count as one failure", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const backend = fakeBackend();
  const held: (() => void)[] = [];
  let failing = false;
  let holding = false;
  let changesSent = 0;
  // Each pass reads the display choices once.
  let passes = 0;
  backendHandler.respond = (request, response) => {
    if (failing && request.url?.startsWith("/v4/sync")) {
      request.resume();
      const refuse = () => { response.writeHead(400, { "content-type": "application/json" }).end("{}"); };
      if (holding) held.push(refuse);
      else refuse();
      return;
    }
    if (request.url === "/v4/settings/schedule_display") {
      if (request.method === "PUT") changesSent += 1;
      else if (failing) passes += 1;
    }
    backend.respond(request, response);
  };
  schoolHandler.respond = fakeSchoolLogin();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const state = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
    await launchReadsDone(page);
    await expect.poll(state).toMatchObject({ state: "ok", syncing: false });

    failing = holding = true;
    await advanceMainClock(desktop, minute);
    await expect.poll(() => held.length).toBeGreaterThan(0);
    await expect.poll(() => passes).toBe(1);
    await delay(300);
    await page.evaluate(() => window.tigerDuck.setDeviceSetting("alwaysShowAllPeriods", true));
    await delay(300);
    expect(passes).toBe(1);

    holding = false;
    for (const refuse of held.splice(0)) refuse();
    await expect.poll(() => passes).toBe(2);
    await expect.poll(() => changesSent).toBe(1);
    await expect.poll(state).toMatchObject({ state: "failed", syncing: false });
    const waits = await mainClockWaits(desktop);
    expect(waits).not.toContain(4 * minute);
    expect(waits).toContain(2 * minute);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: startsAt });
});

test("a school connection without a TigerDuck session skips the sync instead of failing it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const backend = fakeBackend();
  backend.refusesLogin = true;
  backendHandler.respond = backend.respond;
  schoolHandler.respond = fakeSchoolLogin();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getSyncStatus())).device.signInFailed)
      .toBe(true);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect((await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync.state).toBe("unknown");
    expect(backend.syncRequests).toBe(0);
  }, testInfo, desktopOptions);
});

test("a refused TigerDuck sign-in is tried again by itself only every five minutes, until it works", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const backend = fakeBackend();
  backend.refusesLogin = true;
  backendHandler.respond = backend.respond;
  schoolHandler.respond = fakeSchoolLogin();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const pass = async (time: number) => {
      await advanceMainClock(desktop, time);
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      await delay(300);
      return backend.logins;
    };
    const status = () => page.evaluate(() => window.tigerDuck.getSyncStatus());
    await expect.poll(() => backend.logins).toBe(1);
    expect(await pass(4 * minute)).toBe(1);
    expect(await pass(minute)).toBe(2);
    // The second refusal holds the next try back as the first did.
    expect(await pass(4 * minute)).toBe(2);
    expect((await status()).device.signInFailed).toBe(true);
    expect(backend.syncRequests).toBe(0);

    backend.refusesLogin = false;
    expect(await pass(minute)).toBe(3);
    await expect.poll(async () => (await status()).services.tigerSync.state).toBe("ok");
    expect((await status()).device.signInFailed).toBe(false);
    expect(backend.syncRequests).toBeGreaterThan(0);
    // The session is in use, so the next pass does not sign in again.
    const synced = backend.syncRequests;
    expect(await pass(5 * minute)).toBe(3);
    await expect.poll(() => backend.syncRequests).toBeGreaterThan(synced);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: startsAt });
});

test("an automatic retry that fails again recovers by itself and sends a waiting change once", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const backend = fakeBackend();
  /** Every choice document sent, and whether TigerSync took it. It keeps what it took. */
  const sent: boolean[] = [];
  let kept: unknown;
  backendHandler.respond = async (request, response) => {
    if (request.url !== "/v4/settings/schedule_display" || backend.state.failure) {
      if (request.method === "PUT") sent.push(false);
      return backend.respond(request, response);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.method === "PUT") {
      sent.push(true);
      kept = (JSON.parse(Buffer.concat(chunks).toString()) as { document: unknown }).document;
    }
    response.writeHead(kept ? 200 : 404, { "content-type": "application/json" })
      .end(JSON.stringify(kept ? { document: kept, revision: 1 } : { error: "settings_document_not_found" }));
  };
  schoolHandler.respond = fakeSchoolLogin();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const state = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
    const settled = () => expect.poll(async () => (await state()).syncing).toBe(false);
    await expect.poll(async () => (await state()).state).toBe("ok");
    await settled();
    const retriedAfter = async (time: number) => {
      const before = backend.syncRequests;
      await advanceMainClock(desktop, time);
      await expect.poll(() => backend.syncRequests).toBeGreaterThan(before);
      await delay(300);
      await settled();
    };

    backend.state.failure = 400;
    await page.evaluate(() => window.tigerDuck.setDeviceSetting("alwaysShowAllPeriods", true));
    await expect.poll(async () => (await state()).state).toBe("failed");
    await settled();
    await retriedAfter(2 * minute);
    expect((await state()).state).toBe("failed");
    expect(sent.filter(Boolean)).toEqual([]);

    backend.state.failure = undefined;
    await retriedAfter(4 * minute);
    await expect.poll(async () => (await state()).state).toBe("ok");
    expect(sent.filter(Boolean)).toHaveLength(1);
    const attempts = sent.length;
    await retriedAfter(minute);
    expect((await state()).state).toBe("ok");
    expect(sent).toHaveLength(attempts);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: startsAt });
});

test("a sync asked for during the launch's slow sign-in waits for it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const backend = fakeBackend();
  backendHandler.respond = backend.respond;
  const school = fakeSchoolLogin();
  const held: (() => void)[] = [];
  let hold = false;
  schoolHandler.respond = (request, response) => {
    if (hold) held.push(() => school(request, response));
    else school(request, response);
  };
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(() => backend.syncRequests).toBeGreaterThan(0);
  }, testInfo, options);

  hold = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => held.length).toBeGreaterThan(0);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await expect(refresh).toBeDisabled();
    const before = backend.syncRequests;
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await delay(500);
    expect(backend.syncRequests).toBe(before);
    hold = false;
    for (const answer of held.splice(0)) answer();
    await expect.poll(() => backend.syncRequests).toBeGreaterThan(before);
    await expect(refresh).toBeEnabled();
  }, testInfo, options);
});
