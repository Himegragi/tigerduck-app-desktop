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
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(chunks).toString());
      return response.end(JSON.stringify(fields.get("courseid") === "3" &&
        fields.get("wstoken") === "fixture-webservice-token" ? sections : []));
    }
    return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const course = page.getByRole("dialog", { name: "Networks" });
  const entry = course.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Materials 4" });
  await expect(entry).toBeVisible();
  await entry.click();
  const files = page.getByRole("dialog", { name: "Materials" });
  await expect(files.getByRole("heading", { level: 3 })).toHaveText(["Week B", "Week A"]);
  await expect(files.getByRole("listitem")).toHaveText(["Slides & notes", "Examples2", "b.txt", "a.txt", "Reading"]);
  await files.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});
