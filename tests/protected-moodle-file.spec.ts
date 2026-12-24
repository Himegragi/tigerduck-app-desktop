import type { ElectronApplication, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { withDesktop } from "./fixtures/electron";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({
  systemLanguages: ["en-US"],
  desktop: async ({ desktopOptions }, use, info) =>
    withDesktop(use, info, { ...desktopOptions, testKeystore: "available" }),
});

for (const scenario of ["ordinary path", "declared attachment", "access error once", "access error twice", "expired token", "compact expired token", "compact attachment", "validation unavailable"]) {
  test("protected Moodle file handles " + scenario, async ({ desktop, page, schoolHandler, backendHandler }) => {
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    let validToken = "fixture-webservice-token";
    let moodle = fakeAssignmentSchool({ webserviceToken: validToken });
    const expired = scenario.endsWith("expired token");
    let requests = 0;
    let logins = 0;
    const error = { error: "Access denied", errorcode: "accessexception", stacktrace: null, debuginfo: null, reproductionlink: null };
    const compact = JSON.stringify({ errorcode: "invalidtoken" });
    const payload = scenario === "compact attachment" || scenario === "validation unavailable" ? compact : JSON.stringify(scenario === "declared attachment" ? error : { errorcode: "example" });
    schoolHandler.respond = async (request, response) => {
      const url = new URL(request.url!, "http://localhost");
      if (url.pathname === "/mobile-result") {
        logins++;
        return moodle(request, response);
      }
      if (scenario === "validation unavailable" && requests === 1 &&
          url.searchParams.get("wsfunction") === "core_webservice_get_site_info") return response.writeHead(503).end();
      if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const token = new URLSearchParams(Buffer.concat(chunks).toString()).get("token");
        if (token !== validToken || url.searchParams.has("token")) return response.writeHead(403).end();
        requests++;
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        if (requests === 1 && expired) {
          validToken = "renewed-token";
          moodle = fakeAssignmentSchool({ webserviceToken: validToken });
          if (scenario === "compact expired token") return response.end(compact);
        }
        if (requests === 1 && scenario === "expired token" || scenario === "access error once" && requests === 1 ||
            scenario === "access error twice" && requests <= 2)
          return response.end(JSON.stringify({ ...error, errorcode: scenario === "expired token" ? "invalidtoken" : "accessexception" }));
        if (scenario === "declared attachment") response.setHeader("Content-Disposition", 'attachment; filename="data.json"');
        return response.end(payload);
      }
      if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
        const path = scenario === "ordinary path" ? "/pluginfile.php" : "/webservice/pluginfile.php";
        return response.end(JSON.stringify([{ id: 1, name: "Week", modules: [{ id: 2, instance: 2, name: "Dataset",
          modname: "resource", contents: [{ type: "file", filename: "data.json",
            fileurl: "https://moodle2.ntust.edu.tw" + path + "/3/data.json" }] }] }]));
      }
      return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await desktop.evaluate(({ shell }) => { shell.openPath = async path => { Reflect.set(shell, "dataset", path); return ""; }; });
    await signInToSchool(page);
    await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await page.getByRole("button", { name: "Materials 1" }).click();
    const before = logins;
    const file = page.getByRole("button", { name: "Dataset" });
    const opened = () => desktop.evaluate(({ shell }) => Reflect.get(shell, "dataset") as string | undefined);
    await file.click();
    if (scenario === "access error twice" || scenario === "validation unavailable") {
      await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
      expect(await opened()).toBeUndefined();
      await file.click();
    }
    await expect.poll(opened).toBeTruthy();
    expect(await readFile((await opened())!, "utf8")).toBe(payload);
    expect(logins - before).toBe(expired ? 1 : 0);
    // Like Mac, an access error gets one more try by itself; a second one is told to the student.
    expect(requests).toBe(scenario === "access error twice" ? 3
      : expired || scenario === "access error once" || scenario === "validation unavailable" ? 2 : 1);
  });
}

// The one more try after an access error happens inside one download, which still cancels, keeps its
// failure and gives way to a later click like any other.
type Answer = "accessexception" | "invalidtoken" | "file";

/** Two files whose requests are held until the test answers them, on the materials page. */
async function openHeldFiles({ desktop, page, schoolHandler, backendHandler }: {
  desktop: ElectronApplication; page: Page; schoolHandler: { respond: RequestListener }; backendHandler: { respond: RequestListener };
}) {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  let token = "fixture-webservice-token";
  let moodle = fakeAssignmentSchool({ webserviceToken: token });
  const held: { name: string; answer: (answer: Answer) => void }[] = [];
  const counts = { logins: 0, requests: 0 };
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url!, "http://localhost");
    if (url.pathname === "/mobile-result") counts.logins++;
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      request.resume();
      counts.requests++;
      held.push({ name: url.pathname.split("/").at(-1)!, answer: answer => {
        if (answer === "file") return response.writeHead(200, { "content-type": "application/octet-stream" }).end("course bytes");
        if (answer === "invalidtoken") {
          token = "renewed-token";
          moodle = fakeAssignmentSchool({ webserviceToken: token });
        }
        response.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({ error: "Refused", errorcode: answer, stacktrace: null, debuginfo: null }));
      } });
      return;
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week", modules: ["first.txt", "second.txt"].map((filename, index) => (
        { id: index + 2, instance: index + 2, name: filename, modname: "resource", contents: [{ type: "file", filename,
          fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/" + filename }] })) }]));
    }
    return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ ipcMain, shell }) => {
    const seen = { opened: [] as string[], answered: 0 };
    Reflect.set(globalThis, "heldFiles", seen);
    shell.openPath = async path => { seen.opened.push(path.split(/[\\/]/).at(-1)!); return ""; };
    const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => Promise<unknown>>;
    const open = handlers.get("timetable:open-course-file")!;
    handlers.set("timetable:open-course-file", async (...args) => {
      try { return await open(...args); } finally { seen.answered += 1; }
    });
  });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 2" }).click();
  const system = () => desktop.evaluate(() => Reflect.get(globalThis, "heldFiles") as { opened: string[]; answered: number });
  /** Waits for the next request of a file and answers it. */
  async function answer(name: string, as: Answer) {
    await expect.poll(() => held.some(request => request.name === name)).toBe(true);
    held.splice(held.findIndex(request => request.name === name), 1)[0].answer(as);
  }
  return { panel: page.getByRole("dialog"), held, counts, system, answer };
}

test("a download cancelled during its one more try opens nothing and says nothing", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { panel, held, counts, system, answer } = await openHeldFiles({ desktop, page, schoolHandler, backendHandler });
  await panel.getByRole("button", { name: "first.txt" }).click();
  await answer("first.txt", "accessexception");
  await expect.poll(() => held.length).toBe(1);
  await panel.getByRole("button", { name: "Cancel first.txt" }).click();
  await expect(panel.getByRole("progressbar")).toHaveCount(0);
  await expect.poll(async () => (await system()).answered).toBe(2);
  expect(await system()).toMatchObject({ opened: [] });
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(counts.requests).toBe(2);
});

test("a download refused for access twice keeps its failure after the page is left", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { panel, counts, answer } = await openHeldFiles({ desktop, page, schoolHandler, backendHandler });
  await panel.getByRole("button", { name: "first.txt" }).click();
  await answer("first.txt", "accessexception");
  await answer("first.txt", "accessexception");
  const failure = panel.getByRole("alert");
  await expect(failure).toHaveText("The Moodle webservice is currently unavailable.");
  await panel.getByRole("button", { name: "Back", exact: true }).click();
  await expect(failure).toHaveCount(0);
  await panel.getByRole("button", { name: "Materials 2" }).click();
  await expect(failure).toHaveText("The Moodle webservice is currently unavailable.");
  expect(counts.requests).toBe(2);
});

test("a download on its one more try gives way to a file clicked later", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { panel, held, system, answer } = await openHeldFiles({ desktop, page, schoolHandler, backendHandler });
  await panel.getByRole("button", { name: "first.txt" }).click();
  await expect.poll(() => held.length).toBe(1);
  await panel.getByRole("button", { name: "second.txt" }).click();
  await expect.poll(() => held.length).toBe(2);
  await answer("first.txt", "accessexception");
  await answer("first.txt", "file");
  await expect.poll(async () => (await system()).answered).toBe(1);
  await answer("second.txt", "file");
  await expect.poll(async () => (await system()).answered).toBe(2);
  expect((await system()).opened).toEqual(["second.txt"]);
});

test("a token renewed for a download gets its own one more try", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { panel, counts, system, answer } = await openHeldFiles({ desktop, page, schoolHandler, backendHandler });
  const logins = counts.logins;
  await panel.getByRole("button", { name: "first.txt" }).click();
  for (const as of ["accessexception", "invalidtoken", "accessexception", "file"] as const) await answer("first.txt", as);
  await expect.poll(async () => (await system()).opened).toEqual(["first.txt"]);
  expect(counts).toEqual({ logins: logins + 1, requests: 4 });
});
