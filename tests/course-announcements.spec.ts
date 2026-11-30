import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("read the selected course's news forum and return through both panel levels", async ({
  page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let location = "room 102";
  let hours = "Office hours";
  schoolHandler.respond = async (request, response) => {
    const operation = new URL(request.url!, "http://localhost").searchParams.get("wsfunction");
    if (!operation?.startsWith("mod_forum_")) {
      return request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (operation === "mod_forum_get_forums_by_courses" && fields.get("courseids[0]") === "3") {
      return response.end(JSON.stringify([
        { id: 5, course: 3, type: "general", numdiscussions: 9, unreadpostscount: 0 },
        { id: 8, course: 3, type: "news", numdiscussions: 2, unreadpostscount: 1 },
      ]));
    }
    if (operation === "mod_forum_get_forum_discussions" && fields.get("forumid") === "8") {
      return response.end(JSON.stringify({ discussions: [
        { discussion: 14, name: "Lab location", message: `<p>Meet in <b>${location}</b>.</p>`, numunread: 1, userfullname: "Dr. Liu" },
        { discussion: 16, name: hours, message: "Fridays", numunread: 0 },
      ] }));
    }
    return response.writeHead(400).end();
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const panel = page.getByRole("dialog");
  const entry = panel.getByRole("button", { name: /Announcements.*2/ });
  await expect(entry.getByLabel("Unread", { exact: true })).toBeVisible();
  await entry.click();
  await expect(panel.getByRole("button", { name: /Office hours/ })).toBeVisible();
  hours = "New office hours";
  await page.keyboard.press("Control+r");
  await expect(panel.getByRole("button", { name: /New office hours/ })).toBeVisible();
  const lab = panel.getByRole("button", { name: /Lab location/ });
  await lab.click();
  await expect(panel.getByRole("article")).toContainText("Meet in room 102.");
  location = "room 208";
  await page.keyboard.press("Control+r");
  await expect(panel.getByRole("article")).toContainText("Meet in room 208.");
  await panel.getByRole("button", { name: "Back" }).click();
  await expect(lab).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await entry.click();
  await lab.click();
  await page.keyboard.press("Escape");
  await expect(lab).toBeFocused();
  await panel.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
});

test("a damaged news count preserves the last announcements until Moodle confirms zero", async ({
  page, schoolHandler, backendHandler,
}) => {
  const moodle = fakeAssignmentSchool();
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  let count: unknown = 1;
  schoolHandler.respond = (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: count }]));
    if (req.url?.includes("mod_forum_get_forum_discussions"))
      return res.end(JSON.stringify({ discussions: [{ discussion: 7, name: "Room change", message: "Lab 2" }] }));
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await expect(page.getByRole("button", { name: /Assignments.*[0-9]/ })).toBeVisible();
  const read = () => page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
  expect((await read()).data?.[0].title).toBe("Room change");
  for (count of [undefined, "unknown", -1, 0.5]) {
    expect(await read()).toMatchObject({ error: "unavailable", data: [{ title: "Room change" }] });
  }
  count = 0;
  expect(await read()).toEqual({ data: [] });
});
