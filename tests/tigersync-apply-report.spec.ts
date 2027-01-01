import type { ElectronApplication, Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { gzipSync } from "node:zlib";
import { withDesktop } from "./fixtures/electron";
import { advanceMainClock, passTimeBeforeTimers } from "./fixtures/main-clock";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

const otherStudentId = "OTHER-STUDENT";

interface AppliedReport {
  body: Record<string, unknown>;
  authorization?: string;
}

interface FakeSyncState {
  revision: number;
  changes: Array<{ entity_type: string; operation: string }>;
  fullMode: "ok" | "malformed" | "invalid-course" | "http500";
  /** The device preferences write: a connection dropped with no answer, or an HTTP refusal. */
  preferencesFailure?: "lost" | number;
  appliedFailure?: number;
  /** The schedule_display settings document (#206): ok (never written), an unreadable
   * answer, a connection dropped with no answer, or an HTTP refusal with that status. */
  scheduleMode: "ok" | "invalid" | "lost" | number;
  /** The pen_pals settings document (#219): the same, without the unreadable answer. */
  penPalDocumentMode: "ok" | "lost" | number;
  reports: AppliedReport[];
  order: string[];
  fullRequests: number;
  preferencesRequests: number;
  courseUploads: number;
  scheduleRequests: number;
  penPalDocumentRequests: number;
  penPalRequests: number;
}

function fakeSyncState(): FakeSyncState {
  return {
    revision: 1, changes: [], fullMode: "ok", scheduleMode: "ok", penPalDocumentMode: "ok", reports: [],
    order: [], fullRequests: 0, preferencesRequests: 0, courseUploads: 0, scheduleRequests: 0, penPalDocumentRequests: 0, penPalRequests: 0,
  };
}

async function readJson(request: import("node:http").IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
}

function fakeSyncBackend(state: FakeSyncState): RequestListener {
  return async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (path === "/v4/sync/applied") {
      state.reports.push({ body: await readJson(request), authorization: request.headers.authorization });
      state.order.push("applied");
      if (state.appliedFailure) return reply(state.appliedFailure, { error: "fixture_unavailable" });
      return response.writeHead(204).end();
    }
    if (path === "/v4/settings/schedule_display") {
      state.scheduleRequests++;
      state.order.push("schedule");
      if (state.scheduleMode === "lost") return request.socket.destroy();
      request.resume();
      if (typeof state.scheduleMode === "number") return reply(state.scheduleMode, { error: "fixture_refused" });
      if (request.method === "GET") {
        if (state.scheduleMode === "invalid") return reply(200, { document: "not-a-document", revision: 1 });
        return reply(404, { error: "settings_document_not_found" });
      }
      return reply(200, { revision: 1 });
    }
    if (path === "/v4/settings/pen_pals") {
      // The pen_pals settings document (#219): never written reads as empty on the Mac
      // backend (404 with this error code), like schedule_display above.
      state.penPalDocumentRequests++;
      if (state.penPalDocumentMode === "lost") return request.socket.destroy();
      request.resume();
      if (typeof state.penPalDocumentMode === "number") {
        return reply(state.penPalDocumentMode, { error: "fixture_refused" });
      }
      return request.method === "GET"
        ? reply(404, { error: "settings_document_not_found" }) : reply(200, { revision: 1 });
    }
    if (path === "/v4/pen-pals") {
      state.penPalRequests++;
      request.resume();
      return reply(200, { pen_pals: [], last_sharing_device: true, version: "v1" });
    }
    if (path.endsWith("/preferences")) {
      state.preferencesRequests++;
      if (state.preferencesFailure === "lost") return request.socket.destroy();
      request.resume();
      if (state.preferencesFailure) return reply(state.preferencesFailure, { error: "fixture_unavailable" });
      state.order.push("preferences");
      return reply(200, {});
    }
    if (path === "/v4/sync/revision") return reply(200, { revision: state.revision });
    if (path === "/v4/sync") {
      return reply(200, {
        current_revision: state.revision,
        returned_until_revision: state.revision,
        has_more: false,
        changes: state.changes,
      });
    }
    if (path === "/v4/sync/full") {
      state.fullRequests++;
      state.order.push("full");
      if (state.fullMode === "http500") return reply(500, { error: "fixture_unavailable" });
      if (state.fullMode === "malformed") {
        return response.writeHead(200, { "content-type": "application/json" }).end('{"current_revision":');
      }
      return reply(200, {
        current_revision: state.revision,
        courses: state.fullMode === "invalid-course" ? [42] : [],
        course_overrides: [],
        assignments: [],
        assignment_overrides: [],
      });
    }
    if (path === "/v4/sync/courses/upload") {
      state.courseUploads++;
      request.resume();
      return reply(200, { accepted_keys: [] });
    }
    return fakeTeachingTerm(request, response);
  };
}

async function requestTigerSync(page: Page) {
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
}

async function tigerSyncState(page: Page) {
  return (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync.state;
}

/** The two settings documents whose outcome settles a pass's apply report. */
const scheduleDisplayDocument = { label: "schedule display", mode: "scheduleMode", requests: "scheduleRequests" } as const;
const penPalsDocument = { label: "pen pals", mode: "penPalDocumentMode", requests: "penPalDocumentRequests" } as const;

test("sync apply report: an applied full answer is reported once without a code, after the read", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await expect(await signInToSchool(page)).toHaveCount(0);

  await expect.poll(() => state.reports.map((report) => report.body)).toEqual([{ result: "applied" }]);
  expect(state.reports[0].authorization).toMatch(/^Bearer /);
  expect(state.order.indexOf("full")).toBeLessThan(state.order.indexOf("applied"));
  await expect.poll(async () =>
    (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync.state).toBe("ok");
});

test("sync apply report: an old backend without the endpoint does not disturb the sync", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.appliedFailure = 404;
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await expect(await signInToSchool(page)).toHaveCount(0);

  await expect.poll(() => state.reports.length).toBe(1);
  await expect.poll(async () =>
    (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync.state).toBe("ok");
  await requestTigerSync(page);
  await page.waitForTimeout(300);
  expect(state.reports).toHaveLength(1);
});

test("sync apply report: a failed answer that cannot be applied is reported as apply", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.fullMode = "invalid-course";
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await expect(await signInToSchool(page)).toHaveCount(0);

  await expect.poll(() => state.reports.map((report) => report.body))
    .toEqual([{ result: "failed", code: "apply" }]);
});

test("sync apply report: settings that did not finish are reported as settings, then applied", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.preferencesFailure = 503;
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await expect(await signInToSchool(page)).toHaveCount(0);

  await expect.poll(() => state.reports.map((report) => report.body))
    .toEqual([{ result: "failed", code: "settings" }]);

  state.preferencesFailure = undefined;
  // A follow-up pass already in flight can consume one advance while still reporting
  // the suppressed settings result, so keep offering a fresh change until it lands.
  await expect.poll(async () => {
    if (state.reports.some((report) => report.body.result === "applied")) return true;
    state.revision++;
    state.changes = [{ entity_type: "bulletin", operation: "upsert" }];
    await requestTigerSync(page);
    await page.waitForTimeout(700);
    return false;
  }, { timeout: 15_000 }).toBe(true);
  expect(state.reports.map((report) => report.body))
    .toEqual([{ result: "failed", code: "settings" }, { result: "applied" }]);
});

test("sync apply report: an applied answer withheld for a lost device preference response is reported when it recovers unchanged", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.preferencesFailure = "lost";
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await expect(await signInToSchool(page)).toHaveCount(0);

  // The full answer applies while the preferences write gets no response: the server
  // refused nothing, so there is neither a settings failure nor an early applied report.
  await expect.poll(() => state.preferencesRequests).toBeGreaterThan(0);
  await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
  await expect.poll(() => tigerSyncState(page)).toBe("failed");
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([]);

  // A retry that is lost again stays just as silent.
  const dropped = state.preferencesRequests;
  await requestTigerSync(page);
  await expect.poll(() => state.preferencesRequests).toBeGreaterThan(dropped);
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([]);

  // Recovery reads no new answer: the revision has not moved, yet the owed report is sent once.
  const reads = state.fullRequests;
  state.preferencesFailure = undefined;
  await requestTigerSync(page);
  await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
    .toEqual([{ result: "applied" }]);
  await requestTigerSync(page);
  await page.waitForTimeout(500);
  expect(state.reports.map((report) => report.body)).toEqual([{ result: "applied" }]);
  expect(state.fullRequests).toBe(reads);
});

test("sync apply report: a transport failure with an unknown error code keeps settings pending instead of failed", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));

  // Reject settings transport calls with an error code outside connectionErrorCodes before sign-in.
  await desktop.evaluate(() => {
    const original = globalThis.fetch;
    let intercepted = 0;
    Reflect.set(globalThis, "__tigerSyncTransportTest", {
      restore: () => { globalThis.fetch = original; },
      intercepted: () => intercepted,
    });
    globalThis.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/preferences") || url.includes("/v4/settings/schedule_display")) {
        intercepted += 1;
        const cause = Object.assign(new Error("broken pipe"), { code: "EPIPE" });
        return Promise.reject(new TypeError("fetch failed", { cause }));
      }
      return original(input, init);
    };
  });

  await expect(await signInToSchool(page)).toHaveCount(0);

  await expect.poll(() => desktop.evaluate(() =>
    (Reflect.get(globalThis, "__tigerSyncTransportTest") as { intercepted: () => number }).intercepted(),
  )).toBeGreaterThanOrEqual(2);
  await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
  await expect.poll(() => tigerSyncState(page)).toBe("failed");
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([]);

  const reads = state.fullRequests;
  await desktop.evaluate(() => {
    (Reflect.get(globalThis, "__tigerSyncTransportTest") as { restore: () => void }).restore();
  });
  await requestTigerSync(page);
  await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
    .toEqual([{ result: "applied" }]);
  expect(state.fullRequests).toBe(reads);
});

async function interruptCourseUploads(desktop: ElectronApplication) {
  await desktop.evaluate(() => {
    const original = globalThis.fetch;
    let uploads = 0;
    Reflect.set(globalThis, "__tigerSyncUploadTransportTest", {
      restore: () => { globalThis.fetch = original; },
      uploads: () => uploads,
    });
    globalThis.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/v4/sync/courses/upload")) {
        uploads += 1;
        const cause = Object.assign(new Error("broken pipe"), { code: "EPIPE" });
        return Promise.reject(new TypeError("fetch failed", { cause }));
      }
      return original(input, init);
    };
  });
  return {
    attempts: () => desktop.evaluate(() =>
      (Reflect.get(globalThis, "__tigerSyncUploadTransportTest") as { uploads: () => number }).uploads()),
    restore: () => desktop.evaluate(() => {
      (Reflect.get(globalThis, "__tigerSyncUploadTransportTest") as { restore: () => void }).restore();
    }),
  };
}

test("sync apply report: an unknown-code transport failure on a course upload defers the report until upload recovers", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await expect(page.getByRole("table", { name: "Class table" }).getByRole("button").first()).toBeVisible();
    await requestTigerSync(page);
    const applied = { result: "applied" };
    const reports = () => state.reports.map((report) => report.body);
    await expect.poll(reports).toEqual([applied]);
    await expect.poll(() => state.courseUploads).toBeGreaterThan(0);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));

    await passTimeBeforeTimers(desktop, 600_000);
    const uploads = await interruptCourseUploads(desktop);

    // Refresh the local roster without triggering TigerSync, then read a new answer
    // in the same pass that tries to upload the changed roster.
    schoolHandler.respond = fakeTimetable("Networks", { courseNo: "CS2345678" });
    expect(await page.evaluate(async () => (await window.tigerDuck.refreshTimetable(true)).status)).toBe("updated");
    const { fullRequests, courseUploads, scheduleRequests } = state;
    state.revision = 2;
    state.changes = [{ entity_type: "course", operation: "upsert" }];
    await expect.poll(async () => {
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      return state.fullRequests;
    }).toBeGreaterThan(fullRequests);
    expect(state.scheduleRequests).toBeGreaterThan(scheduleRequests);
    const attempts = await uploads.attempts();
    expect(attempts).toBeGreaterThan(0);
    expect(await tigerSyncState(page)).toBe("failed");
    await page.waitForTimeout(500);
    expect(reports()).toEqual([applied]);

    const reads = state.fullRequests;
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect(await uploads.attempts()).toBe(attempts + 1);
    expect(state.fullRequests).toBe(reads);
    await page.waitForTimeout(500);
    expect(reports()).toEqual([applied]);

    await uploads.restore();
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await expect.poll(reports).toEqual([applied, applied]);
    expect(state.courseUploads).toBe(courseUploads + 1);
    expect(state.fullRequests).toBe(reads);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect(reports()).toEqual([applied, applied]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 2, 2) });
});

test("sync apply report: an unknown-code transport failure on a course upload keeps the report pending instead of apply", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.preferencesFailure = "lost";
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));

  // Reject the course roster upload after the answer was read with an error code outside
  // connectionErrorCodes, while the lost preferences response leaves settings pending.
  const uploads = await interruptCourseUploads(desktop);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("table", { name: "Class table" }).getByRole("button").first()).toBeVisible();
  await requestTigerSync(page);
  await expect.poll(uploads.attempts).toBeGreaterThan(0);
  await expect.poll(() => state.preferencesRequests).toBeGreaterThan(0);
  await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
  await expect.poll(() => tigerSyncState(page)).toBe("failed");
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([]);

  const reads = state.fullRequests;
  await uploads.restore();
  state.preferencesFailure = undefined;
  await requestTigerSync(page);
  await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
    .toEqual([{ result: "applied" }]);
  expect(state.fullRequests).toBe(reads);
});

test("sync apply report: a settings body that fails mid-read with an unknown transport error keeps settings pending", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));

  // A 200 settings response whose body errors with a code outside connectionErrorCodes and
  // zlib's Z_* codes, after the full answer has been read.
  await desktop.evaluate(() => {
    const original = globalThis.fetch;
    let intercepted = 0;
    Reflect.set(globalThis, "__tigerSyncBodyReadTest", {
      restore: () => { globalThis.fetch = original; },
      intercepted: () => intercepted,
    });
    globalThis.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v4/settings/schedule_display")) {
        intercepted += 1;
        const failure = Object.assign(new Error("body read interrupted"), { code: "EBROKEN_BODY" });
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"document":'));
            controller.error(failure);
          },
        });
        return Promise.resolve(new Response(stream, {
          status: 200, headers: { "content-type": "application/json" },
        }));
      }
      return original(input, init);
    };
  });

  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(() => desktop.evaluate(() =>
    (Reflect.get(globalThis, "__tigerSyncBodyReadTest") as { intercepted: () => number }).intercepted(),
  )).toBeGreaterThan(0);
  await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
  await expect.poll(() => tigerSyncState(page)).toBe("failed");
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([]);

  await desktop.evaluate(() => {
    (Reflect.get(globalThis, "__tigerSyncBodyReadTest") as { restore: () => void }).restore();
  });
  await requestTigerSync(page);
  await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
    .toEqual([{ result: "applied" }]);
});

test("sync apply report: a 302 settings response is reported as settings without following the location", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  const sync = fakeSyncBackend(state);
  let redirectTargetRequests = 0;
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (path === "/v4/settings/redirect-target") {
      redirectTargetRequests += 1;
      return response.writeHead(200).end("{}");
    }
    if (path === "/v4/settings/schedule_display") {
      state.scheduleRequests++;
      request.resume();
      return response.writeHead(302, { location: "/v4/settings/redirect-target" }).end();
    }
    return sync(request, response);
  });

  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
    .toEqual([{ result: "failed", code: "settings" }]);
  await page.waitForTimeout(300);
  expect(redirectTargetRequests).toBe(0);
  expect(state.scheduleRequests).toBeGreaterThan(0);
});

const corruptGzip = gzipSync(Buffer.from(JSON.stringify({ document: {}, revision: 1 })));
corruptGzip[corruptGzip.length - 8] = (corruptGzip[corruptGzip.length - 8] ?? 0) ^ 0xff;
// HTTPS fetches also accept Brotli, and each decoder fails with its own error code.
for (const [encoding, corrupt] of [
  ["gzip", corruptGzip], ["br", Buffer.from("not a brotli stream")], ["zstd", Buffer.from("not a zstd frame")],
] as const) {
  test(`sync apply report: a corrupt ${encoding} settings body is reported as settings`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering");
    const state = fakeSyncState();
    const sync = fakeSyncBackend(state);
    backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (path === "/v4/settings/schedule_display") {
        state.scheduleRequests++;
        request.resume();
        return response.writeHead(200, {
          "content-type": "application/json", "content-encoding": encoding,
        }).end(corrupt);
      }
      return sync(request, response);
    });

    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
      .toEqual([{ result: "failed", code: "settings" }]);
  });
}

test("sync apply report: the same result repeats only after ten minutes, a changed one at once", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(() => state.reports.map((report) => report.body)).toEqual([{ result: "applied" }]);

    // An incremental advance is the same result within ten minutes, so it is not reported again.
    state.revision = 2;
    state.changes = [{ entity_type: "bulletin", operation: "upsert" }];
    await requestTigerSync(page);
    await page.waitForTimeout(400);
    expect(state.reports).toHaveLength(1);

    // A changed result is reported at once.
    state.fullMode = "malformed";
    state.revision = 3;
    state.changes = [{ entity_type: "course", operation: "upsert" }];
    await requestTigerSync(page);
    await expect.poll(() => state.reports.map((report) => report.body))
      .toEqual([{ result: "applied" }, { result: "failed", code: "decode" }]);

    await requestTigerSync(page);
    await page.waitForTimeout(400);
    expect(state.reports).toHaveLength(2);

    // The same result is reported again ten minutes later.
    await advanceMainClock(desktop, 600_000);
    await requestTigerSync(page);
    await expect.poll(() => state.reports.map((report) => report.body)).toEqual([
      { result: "applied" }, { result: "failed", code: "decode" }, { result: "failed", code: "decode" },
    ]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 2, 2) });
});

test("sync apply report: a lost full response is not reported as a failed answer", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.fullMode = "http500";
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(() => state.fullRequests).toBe(1);

    await advanceMainClock(desktop, 1000);
    await expect.poll(() => state.fullRequests).toBe(2);
    await advanceMainClock(desktop, 3000);
    await expect.poll(() => state.fullRequests).toBe(3);
    await advanceMainClock(desktop, 5000);
    await expect.poll(async () =>
      (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync.state).toBe("failed");
    expect(state.fullRequests).toBe(4);
    expect(state.reports).toEqual([]);

    state.fullMode = "ok";
    await requestTigerSync(page);
    await expect.poll(() => state.reports.map((report) => report.body)).toEqual([{ result: "applied" }]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 2, 2) });
});

test("sync apply report: a conflict deferred for the student is reported only after it is settled", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const phoneMarks = new Map([[11, "archived"]]);
  const sent: Array<{ id: number; mark: string }> = [];
  const reports: AppliedReport[] = [];
  let revision = 1;
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path === "/v4/sync/applied") {
      reports.push({ body: await readJson(request) });
      return response.writeHead(204).end();
    }
    if (path === "/v4/settings/schedule_display" || path === "/v4/settings/pen_pals") {
      // A never-written settings document (schedule_display #206, pen_pals #219) reads as
      // empty on the Mac backend: 404 with this error code, not a bare 404.
      request.resume();
      return request.method === "GET"
        ? reply(404, { error: "settings_document_not_found" }) : reply(200, { revision: 1 });
    }
    if (path === "/v4/pen-pals") {
      request.resume();
      return reply(200, { pen_pals: [], last_sharing_device: true, version: "v1" });
    }
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") return reply(200, { revision });
    if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (path === "/v4/sync/full") {
      return reply(200, {
        current_revision: revision,
        courses: [],
        course_overrides: [],
        assignments: [],
        assignment_overrides: [...phoneMarks].map(([id, mark]) => ({ moodle_assignment_id: id, local_status: mark })),
      });
    }
    const override = path.match(/^\/v4\/sync\/assignments\/(\d+)\/override$/);
    if (!override) return fakeTeachingTerm(request, response);
    const { local_status: mark } = await readJson(request) as { local_status: string };
    sent.push({ id: Number(override[1]), mark });
    phoneMarks.set(Number(override[1]), mark);
    revision++;
    return reply(200, { local_status: mark, applied: true, local_status_hlc: revision });
  });
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("region", { name: "Upcoming Assignments", exact: true })
      .getByRole("group", { name: "Assignment filter" }).getByRole("button", { name: "Ignored", exact: true }).click();
    const titles = page.getByRole("region", { name: "Upcoming Assignments", exact: true })
      .getByRole("listitem").locator(".home-assignment-title");
    await expect(titles).toHaveText(["Graph traversal"]);
    await expect.poll(() => reports.map((report) => report.body)).toEqual([{ result: "applied" }]);

    const settings = await openSettings(desktop, page, "tigersync");
    const assignments = settings.getByRole("switch", { name: "Assignments", exact: true });
    await assignments.click();
    await expect(assignments).not.toBeChecked();
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    phoneMarks.delete(11);
    revision++;
    await assignments.click();
    await expect(assignments).toBeChecked();
    const alert = settings.getByRole("alertdialog", { name: "Sync conflict", exact: true });
    await expect(alert).toBeVisible();
    await expect(titles).toHaveText(["Graph traversal"]);
    await page.waitForTimeout(400);
    expect(reports).toHaveLength(1);
    expect(sent).toEqual([]);

    await advanceMainClock(desktop, 600_000);
    await alert.getByRole("button", { name: "Use server", exact: true }).click();
    await expect(alert).toBeHidden();
    await expect.poll(() => reports.map((report) => report.body))
      .toEqual([{ result: "applied" }, { result: "applied" }]);
    expect(sent).toEqual([]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 2, 2) });
});

test("sync apply report: a new sign-in reports again under its own account", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [fakeStudentId, otherStudentId] });
  const state = fakeSyncState();
  const sync = fakeSyncBackend(state);
  backendHandler.respond = async (request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      const { student_id: studentId } = await readJson(request);
      const reply = JSON.stringify({
        access_token: `token-${studentId as string}`,
        refresh_token: "fixture-refresh-token",
        token_type: "Bearer",
        expires_in: 3600,
        user: { id: "fixture-user", student_id: studentId, display_name: null },
        device_id: "fixture-server-device",
      });
      return response.writeHead(200, { "content-type": "application/json" }).end(reply);
    }
    return sync(request, response);
  };
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(() => state.reports.map((report) => report.authorization))
    .toEqual([`Bearer token-${fakeStudentId}`]);

  await signOutInSettings(desktop, page);
  // Signing out leaves Enable TigerSync off for the next sign-in.
  await (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
  await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
  await expect.poll(() => state.reports.map((report) => report.authorization))
    .toEqual([`Bearer token-${fakeStudentId}`, `Bearer token-${otherStudentId}`]);

  await signOutInSettings(desktop, page);
  await (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(() => state.reports.map((report) => report.authorization)).toEqual([
    `Bearer token-${fakeStudentId}`,
    `Bearer token-${otherStudentId}`,
    `Bearer token-${fakeStudentId}`,
  ]);
  expect(state.reports.map((report) => report.body))
    .toEqual([{ result: "applied" }, { result: "applied" }, { result: "applied" }]);
});

test("sync apply report: a completed schedule display failure is reported as settings, not apply", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  state.scheduleMode = "invalid";
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  await expect(await signInToSchool(page)).toHaveCount(0);

  // The full answer applied, but this pass's settings step (the schedule_display
  // document, #206) completed and failed: that is "settings", never "apply", and
  // the pen pal read (#216) in the same pass is not held back by it.
  await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
    .toEqual([{ result: "failed", code: "settings" }]);
  await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);

  state.scheduleMode = "ok";
  await expect.poll(async () => {
    if (state.reports.some((report) => report.body.result === "applied")) return true;
    state.revision++;
    state.changes = [{ entity_type: "bulletin", operation: "upsert" }];
    await requestTigerSync(page);
    await page.waitForTimeout(700);
    return false;
  }, { timeout: 15_000 }).toBe(true);
  expect(state.reports.map((report) => report.body))
    .toEqual([{ result: "failed", code: "settings" }, { result: "applied" }]);
});

for (const document of [scheduleDisplayDocument, penPalsDocument]) {
  test(`sync apply report: a lost ${document.label} response is not reported until it recovers`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering");
    const state = fakeSyncState();
    state[document.mode] = "lost";
    backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
    await expect(await signInToSchool(page)).toHaveCount(0);

    // The settings endpoint is unreachable: no applied report may claim the pass
    // finished, and no settings failure may claim it refused. Pen pal reads still run.
    await expect.poll(() => state[document.requests]).toBeGreaterThan(0);
    await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
    await expect.poll(() => tigerSyncState(page)).toBe("failed");
    await page.waitForTimeout(500);
    expect(state.reports).toEqual([]);

    state[document.mode] = "ok";
    await expect.poll(async () => {
      if (state.reports.some((report) => report.body.result === "applied")) return true;
      state.revision++;
      state.changes = [{ entity_type: "bulletin", operation: "upsert" }];
      await requestTigerSync(page);
      await page.waitForTimeout(700);
      return false;
    }, { timeout: 15_000 }).toBe(true);
    expect(state.reports.map((report) => report.body)).toEqual([{ result: "applied" }]);
  });

  test(`sync apply report: an applied answer withheld for a lost ${document.label} response is reported when it recovers unchanged`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering");
    const state = fakeSyncState();
    state[document.mode] = "lost";
    backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
    await expect(await signInToSchool(page)).toHaveCount(0);

    // The full answer applies while the settings read is lost: the report is withheld
    // because settings are still owed, and no new revision arrives afterwards.
    await expect.poll(() => state[document.requests]).toBeGreaterThan(0);
    await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
    await expect.poll(() => tigerSyncState(page)).toBe("failed");
    await page.waitForTimeout(500);
    expect(state.reports).toEqual([]);

    state[document.mode] = "ok";
    await requestTigerSync(page);
    await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
      .toEqual([{ result: "applied" }]);
    await page.waitForTimeout(500);
    expect(state.reports.map((report) => report.body)).toEqual([{ result: "applied" }]);
  });
}

// An HTTP refusal is an answer, not a lost one: like Mac `StampedDocumentSyncer`, whose
// every uncancelled failure is `.failed`, the pass's settings step completed and failed.
for (const [document, status] of [
  [scheduleDisplayDocument, 500], [penPalsDocument, 403], [penPalsDocument, 422],
] as const) {
  test(`sync apply report: an HTTP ${status} from the ${document.label} document is reported as settings, then applied`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering");
    const state = fakeSyncState();
    state[document.mode] = status;
    backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
    await expect(await signInToSchool(page)).toHaveCount(0);

    await expect.poll(() => state.reports.map((report) => report.body), { timeout: 10_000 })
      .toEqual([{ result: "failed", code: "settings" }]);

    // A newer answer applied while the document is still refused is the same result.
    const refused = state[document.requests];
    state.revision++;
    state.changes = [{ entity_type: "bulletin", operation: "upsert" }];
    await requestTigerSync(page);
    await expect.poll(() => state[document.requests]).toBeGreaterThan(refused);
    await page.waitForTimeout(500);
    expect(state.reports).toHaveLength(1);

    state[document.mode] = "ok";
    await expect.poll(async () => {
      if (state.reports.some((report) => report.body.result === "applied")) return true;
      state.revision++;
      state.changes = [{ entity_type: "bulletin", operation: "upsert" }];
      await requestTigerSync(page);
      await page.waitForTimeout(700);
      return false;
    }, { timeout: 15_000 }).toBe(true);
    expect(state.reports.map((report) => report.body))
      .toEqual([{ result: "failed", code: "settings" }, { result: "applied" }]);
  });
}

test("sync apply report: a deferred schedule display waits silently until TigerSync is turned on", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = fakeSyncState();
  backendHandler.respond = withFakeTigerDuckLogin(fakeSyncBackend(state));
  const toggle = (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync", exact: true });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(await signInToSchool(page)).toHaveCount(0);

  // TigerSync off: the display choices queue (deferred, not failed), nothing is
  // applied or reported, and no settings/pen pal read is attempted.
  await requestTigerSync(page);
  await page.waitForTimeout(500);
  expect(state.reports).toEqual([]);
  expect(state.scheduleRequests).toBe(0);
  expect(state.penPalRequests).toBe(0);

  const settings = await openSettings(desktop, page, "tigersync");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect.poll(() => state.reports.map((report) => report.body))
    .toEqual([{ result: "applied" }]);
  await expect.poll(() => state.scheduleRequests).toBeGreaterThan(0);
  await expect.poll(() => state.penPalRequests).toBeGreaterThan(0);
});
