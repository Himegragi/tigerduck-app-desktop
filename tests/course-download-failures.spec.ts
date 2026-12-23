import { mkdir, rm, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { dirname } from "node:path";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

const fileurl = "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf";

test("a failed download says what went wrong, as Mac does", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  const json = (response: ServerResponse, status: number, body: unknown) =>
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
  const moodleError = (errorcode: string) => ({ errorcode, error: "Moodle said no", stacktrace: null, debuginfo: null });
  let file = (response: ServerResponse) => { response.destroy(); };
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) return file(response);
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [{ type: "file", filename: "notes.pdf", fileurl }] },
      ] }]));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => { shell.openPath = async () => ""; });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 1" }).click();
  const panel = page.getByRole("dialog", { name: "Materials" });
  const handout = panel.getByRole("button", { name: "Handout", exact: true });

  const cases: [string, typeof file, string][] = [
    ["connection lost", response => { response.destroy(); },
      "Unable to connect. Please check your network connection."],
    ["connection lost mid-file", response => {
      response.writeHead(200, { "content-type": "application/pdf", "content-length": 100 });
      response.write("par", () => response.destroy());
    }, "Unable to connect. Please check your network connection."],
    ["server error", response => { response.writeHead(500).end("<h1>Internal error</h1>"); },
      "Moodle returned an unexpected HTTP status: 500"],
    ["redirect", response => { response.writeHead(303, { location: "https://moodle2.ntust.edu.tw/" }).end(); },
      "Moodle returned an unexpected HTTP status: 303"],
    ["maintenance", response => { json(response, 200, moodleError("sitemaintenance")); },
      "Moodle is under maintenance. Try again later."],
    ["web service off", response => { json(response, 403, { errorcode: "accessexception" }); },
      "The Moodle webservice is currently unavailable."],
    ["other Moodle error", response => { json(response, 404, moodleError("filenotfound")); },
      "Moodle returned a malformed response: filenotfound"],
    ["token refused twice", response => { json(response, 200, moodleError("invalidtoken")); },
      "Moodle token is no longer valid; reauthorization required."],
  ];
  for (const [name, respond, message] of cases) {
    file = respond;
    await handout.click();
    await expect(panel.getByRole("alert"), name).toHaveText(message);
  }

  // The disk refuses the file: the error describes itself, as on Mac.
  file = response => { response.end("course bytes"); };
  const downloads = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle-downloads");
  await mkdir(dirname(downloads), { recursive: true });
  await rm(downloads, { recursive: true, force: true });
  await writeFile(downloads, "not a folder");
  await handout.click();
  await expect(panel.getByRole("alert")).toContainText(/ENOTDIR|EEXIST|ENOENT/);

  await rm(downloads);
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("a download whose sign-in the school refuses says so", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  let refuse = false;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      refuse = true;
      return response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ errorcode: "invalidtoken", error: "Invalid token", stacktrace: null, debuginfo: null }));
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [{ type: "file", filename: "notes.pdf", fileurl }] },
      ] }]));
    }
    if (refuse && request.method === "POST" && url.pathname === "/account/login" && url.searchParams.get("service") === "moodle") {
      return response.writeHead(200, { "content-type": "text/html" }).end('<p class="validation-summary-errors">Account locked</p>');
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await page.getByRole("button", { name: "Materials 1" }).click();
    const panel = page.getByRole("dialog", { name: "Materials" });
    await panel.getByRole("button", { name: "Handout", exact: true }).click();
    await expect(panel.getByRole("alert")).toHaveText("NTUST SSO rejected the Moodle authorization: Account locked");
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});
