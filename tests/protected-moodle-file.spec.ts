import { readFile } from "node:fs/promises";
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
