import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("course files count visible materials and preserve the school's section and item order", async ({
  page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const file = (filename: string) => ({ type: "file", filename, fileurl: "https://example.edu/" + filename });
  const sections = [
    { id: 80, name: "Week B", modules: [
      { id: 60, instance: 6, name: "Slides &amp; notes", modname: "resource", contents: [file("notes.pdf")] },
      { id: 50, instance: 5, name: "Private", modname: "resource", uservisible: false, contents: [file("draft.pdf")] },
      { id: 40, instance: 4, name: "Examples", modname: "folder", contents: [file("b.txt"), file("a.txt")] },
    ] },
    { id: 20, name: "Week A", modules: [
      { id: 10, instance: 1, name: "Reading", modname: "url", contents: [{ type: "url", fileurl: "https://example.edu" }] },
    ] },
  ];
  const requests: string[] = [];
  let failure: "offline" | "expired" | undefined;
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push(url.searchParams.get("wsfunction") ?? url.pathname);
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      if (failure === "offline") return request.socket.destroy();
      if (failure === "expired") return response.end(JSON.stringify({ errorcode: "invalidtoken" }));
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(chunks).toString());
      return response.end(JSON.stringify(fields.get("courseid") === "3" &&
        fields.get("wstoken") === "fixture-webservice-token" ? sections : []));
    }
    return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  backendHandler.respond = (request, response) => {
    requests.push(request.url ?? "/");
    return fakeTeachingTerm(request, response);
  };
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const course = page.getByRole("dialog", { name: "Networks" });
  const entry = course.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Materials 4" });
  await expect(entry).toBeVisible();
  await entry.click();
  const files = page.getByRole("dialog", { name: "Materials" });
  await expect(files.getByRole("heading", { level: 3 })).toHaveText(["Week B", "Week A"]);
  await expect(files.getByRole("listitem")).toHaveText(["Slides & notes", "Examples2", "Reading"]);
  const examples = files.getByRole("button", { name: /^Examples/ });
  await examples.click();
  const folder = page.getByRole("dialog", { name: "Examples" });
  await expect(folder.getByRole("listitem")).toHaveText(["b.txt", "a.txt"]);
  await folder.getByRole("button", { name: "Back" }).click();
  await expect(examples).toBeFocused();
  await examples.click();
  sections[0].modules[2].contents[0] = file("updated.txt");
  requests.length = 0;
  await page.keyboard.press("Control+r");
  await expect(folder.getByRole("listitem")).toHaveText(["updated.txt", "a.txt"]);
  expect(requests).toEqual(["core_course_get_contents"]);
  failure = "offline";
  await page.keyboard.press("Control+r");
  await expect(folder.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(folder.getByRole("listitem")).toHaveText(["updated.txt", "a.txt"]);
  failure = "expired";
  await page.keyboard.press("Control+r");
  await expect(folder.getByRole("alert")).toHaveText("Session expired");
  await expect(folder.getByRole("listitem")).toHaveText(["updated.txt", "a.txt"]);
  await page.keyboard.press("Escape");
  await expect(examples).toBeFocused();
  failure = undefined;
  sections[0].name = "Updated section";
  requests.length = 0;
  await page.keyboard.press("Control+r");
  const updated = files.getByRole("heading", { name: "Updated section" });
  await expect(updated).toBeVisible();
  expect(requests).toEqual(["core_course_get_contents"]);
  failure = "offline";
  await page.keyboard.press("Control+r");
  await expect(files.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(updated).toBeVisible();
  failure = "expired";
  await page.keyboard.press("Control+r");
  await expect(files.getByRole("alert")).toHaveText("Session expired");
  await expect(updated).toBeVisible();
  failure = undefined;
  await page.keyboard.press("Control+r");
  await expect(files.getByRole("alert")).toHaveCount(0);
  await files.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});
