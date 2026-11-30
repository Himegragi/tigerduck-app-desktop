import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("course members appear once by role and identify the signed-in Moodle user", async ({
  page, schoolHandler, backendHandler,
}) => {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let instructor = "Pat";
  schoolHandler.respond = async (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return timetable(request, response);
    if (!request.url.includes("wsfunction=core_enrol_get_enrolled_users")) return moodle(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (fields.get("courseid") !== "3" || fields.get("wstoken") !== "fixture-webservice-token") {
      return response.writeHead(400).end();
    }
    const member = (id: number, fullname: string, ...roles: string[]) =>
      ({ id, fullname, roles: roles.map(shortname => ({ shortname, name: shortname, sortorder: 0 })) });
    response.end(JSON.stringify([
      member(12, "Sam", "student"), member(42, "B123@Sam", "student"),
      member(53, "B11415001@Jo", "auditor_student"), member(24, "Kim", "student", "teacher"),
      member(10, instructor, "editingteacher"),
    ]));
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const entry = page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Members 5" });
  await entry.click({ timeout: 8000 });
  const list = page.getByRole("dialog", { name: "Members" });
  await expect(list.getByRole("heading", { level: 3 })).toHaveText([
    "Instructor 1", "Teaching assistants 1", "Auditors 1", "Students 2",
  ]);
  const roster = ["Pat", "Kim", "Jo B11415001", "Sam Me B123", "Sam"];
  await expect(list.getByRole("listitem")).toHaveText(roster);
  const search = list.getByRole("searchbox", { name: "Search" });
  await expect(search).toBeVisible();
  await search.fill(" sAm ");
  await expect(list.getByRole("listitem")).toHaveText(["Sam Me B123", "Sam"]);
  await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Students 2"]);
  await search.fill("b12");
  await expect(list.getByRole("listitem")).toHaveText(["Sam Me B123"]);
  await search.fill("computer science");
  await expect(list.getByRole("listitem")).toHaveText(["Jo B11415001"]);
  await search.fill("missing member");
  await expect(list.getByRole("listitem")).toHaveCount(0);
  await list.getByRole("button", { name: "Clear text" }).click();
  await expect(search).toHaveValue("");
  await expect(list.getByRole("heading", { level: 3 })).toHaveText([
    "Instructor 1", "Teaching assistants 1", "Auditors 1", "Students 2",
  ]);
  await expect(list.getByRole("listitem")).toHaveText(roster);
  instructor = "Robin";
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("listitem").first()).toHaveText("Robin");
  const online = schoolHandler.respond;
  schoolHandler.respond = request => request.socket.destroy();
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(list.getByRole("listitem").first()).toHaveText("Robin");
  schoolHandler.respond = online;
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("alert")).toHaveCount(0);
  await list.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});
