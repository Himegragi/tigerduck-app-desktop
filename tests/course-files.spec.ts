import { readFile } from "node:fs/promises";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("material titles display and copy scrubbed URLs while links and files still open", { tag: "@clipboard" }, async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const moodleHost = "https://moodle2.ntust.edu.tw";
  const original = `Read (${moodleHost}/notes?token=synthetic-one&amp;lang=en#intro), then ${moodleHost}/next?x=%20&amp;%2577stoken=synthetic-two!`;
  const visible = `Read (${moodleHost}/notes?lang=en#intro), then ${moodleHost}/next?x=%20!`;
  const clean = `Keep ${moodleHost}/notes?q=a%20b#intro, and https://example.edu/?token=public.`;
  const writtenFile = `Handout (${moodleHost}/tokenpluginfile.php/synthetic-key/3/notes.pdf#page=2)`;
  const handout = `Handout (${moodleHost}/pluginfile.php/3/notes.pdf#page=2)`;
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const download = "/webservice/pluginfile.php/3/notes.pdf";
  const requests: string[] = [];
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: original, modules: [
        { id: 2, instance: 2, name: clean, modname: "url", contents: [
          { type: "url", fileurl: moodleHost + "/notes?token=synthetic-link&lang=en#intro" },
        ] },
      ] }, { id: 2, name: writtenFile, modules: [
        { id: 3, instance: 3, name: writtenFile, modname: "resource", contents: [
          { type: "file", filename: "notes.pdf", fileurl: moodleHost + download + "?wstoken=synthetic-file&lang=en" },
        ] },
      ] }]));
    }
    if (url.pathname === download) {
      requests.push(url.pathname + url.search);
      request.resume();
      return response.end("synthetic handout");
    }
    return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "openedMaterialUrl", url); };
    shell.openPath = async path => { Reflect.set(shell, "openedMaterialPath", path); return ""; };
  });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 2" }).click();
  const materials = page.getByRole("dialog", { name: "Materials" });
  const heading = materials.getByRole("heading", { level: 3 }).first();
  const fileHeading = materials.getByRole("heading", { level: 3, name: handout, exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveText(visible);
  const link = materials.getByRole("button", { name: clean, exact: true });
  const file = materials.getByRole("button", { name: handout, exact: true });
  await expect(link).toBeVisible();
  await expect(file).toBeVisible();
  const previousClipboard = await desktop.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await page.bringToFront();
    for (const [label, text] of [[heading, visible], [link, clean], [fileHeading, handout]] as const) {
      await label.evaluate(element => {
        const selection = window.getSelection()!;
        selection.selectAllChildren(element);
      });
      await page.keyboard.press("Control+c");
      await expect.poll(() => desktop.evaluate(({ clipboard }) => clipboard.readText())).toBe(text);
    }
  } finally {
    await desktop.evaluate(({ clipboard }, text) => clipboard.writeText(text), previousClipboard);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
  }
  await file.click();
  const downloadedPath = () => desktop.evaluate(({ shell }) => Reflect.get(shell, "openedMaterialPath") as string);
  await expect.poll(() => requests).toEqual([download + "?lang=en"]);
  await expect.poll(downloadedPath, { timeout: 15_000 }).toEqual(expect.any(String));
  expect(await readFile(await downloadedPath(), "utf8")).toBe("synthetic handout");
  await link.click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "openedMaterialUrl")))
    .toBe(moodleHost + "/notes?lang=en#intro");
});

test("course files count visible materials and preserve the school's section and item order", async ({
  schoolOrigin, desktop, page, schoolHandler, backendHandler,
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
  // Only the school's requests are counted: TigerSync and others ask the backend on their own at any time.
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
  await expect(files.getByRole("listitem")).toHaveText(["Slides & notes0 KB · PDF", "Examples2", "Reading"]);
  const search = files.getByRole("searchbox", { name: "Search" });
  await expect(search).toBeVisible();
  await search.fill(" B.TXT ");
  await expect(files.getByRole("heading", { level: 3 })).toHaveText(["Week B"]);
  await expect(files.getByRole("listitem")).toHaveText(["Examples1", "b.txt0 KB · TXT"]);
  await search.fill("notes.pdf");
  await expect(files.getByRole("listitem")).toHaveText(["Slides & notes0 KB · PDF"]);
  await search.fill("week a");
  await expect(files.getByRole("listitem")).toHaveText(["Reading"]);
  await search.fill("private");
  await expect(files.getByRole("listitem")).toHaveCount(0);
  await search.clear();
  await expect(files.getByRole("heading", { level: 3 })).toHaveText(["Week B", "Week A"]);
  await expect(files.getByRole("listitem")).toHaveText(["Slides & notes0 KB · PDF", "Examples2", "Reading"]);
  const examples = files.getByRole("button", { name: /^Examples/ });
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await examples.click();
  const folder = page.getByRole("dialog", { name: "Examples" });
  await expect(folder.getByRole("listitem")).toHaveText(["b.txt0 KB · TXT", "a.txt0 KB · TXT"]);
  await folder.getByRole("button", { name: "b.txt" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in Moodle" }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/folder/view.php?id=40`);
  await folder.getByRole("button", { name: "Back" }).click();
  await expect(examples).toBeFocused();
  await examples.click();
  sections[0].modules[2].contents[0] = file("updated.txt");
  requests.length = 0;
  await page.keyboard.press("Control+r");
  await expect(folder.getByRole("listitem")).toHaveText(["updated.txt0 KB · TXT", "a.txt0 KB · TXT"]);
  expect(requests).toEqual(["core_course_get_contents"]);
  failure = "offline";
  await page.keyboard.press("Control+r");
  await expect(folder.locator(".moodle-refresh-note button")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(folder.getByRole("listitem")).toHaveText(["updated.txt0 KB · TXT", "a.txt0 KB · TXT"]);
  failure = "expired";
  await page.keyboard.press("Control+r");
  // As on Mac, an expired sign-in over saved files is only noted.
  await expect(folder.locator(".moodle-refresh-note button")).toHaveText("Couldn't refresh");
  await expect(folder.getByRole("alert")).toHaveCount(0);
  await expect(folder.getByRole("listitem")).toHaveText(["updated.txt0 KB · TXT", "a.txt0 KB · TXT"]);
  await page.keyboard.press("Escape");
  await expect(examples).toBeFocused();
  failure = undefined;
  await files.getByText("Reading", { exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl"))).toBe("https://example.edu/");
  for (const [name, path] of [
    ["Slides & notes", "resource/view.php?id=60"], ["a.txt", "folder/view.php?id=40"], ["Reading", "url/view.php?id=10"],
  ]) {
    if (name === "a.txt") await search.fill(name);
    await files.getByText(name, { exact: true }).click({ button: "right" });
    const action = page.getByRole("menuitem", { name: "Open in Moodle" });
    await expect(action).toBeVisible();
    await action.click();
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
      .toBe(`${schoolOrigin}/mod/${path}`);
    await search.clear();
  }
  sections[0].name = "Updated section";
  requests.length = 0;
  await page.keyboard.press("Control+r");
  const updated = files.getByRole("heading", { name: "Updated section" });
  await expect(updated).toBeVisible();
  expect(requests).toEqual(["core_course_get_contents"]);
  failure = "offline";
  await page.keyboard.press("Control+r");
  await expect(files.locator(".moodle-refresh-note button")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(updated).toBeVisible();
  failure = "expired";
  await page.keyboard.press("Control+r");
  await expect(files.locator(".moodle-refresh-note button")).toHaveText("Couldn't refresh");
  await expect(files.getByRole("alert")).toHaveCount(0);
  await expect(updated).toBeVisible();
  // The course itself keeps the way to sign in again.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Sign in again" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /Materials 4/ }).click();
  failure = undefined;
  await page.keyboard.press("Control+r");
  await expect(files.locator(".moodle-refresh-note button")).toHaveCount(0);
  await files.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});

for (const weekly of [false, true]) {
  test(`opening materials finds the current ${weekly ? "numbered" : "dated"} section and allows browsing outside the term`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    const moodle = fakeAssignmentSchool(weekly ? { networkFormat: "weeks", networkStart: Date.parse("2025-09-22T00:00:00+08:00") / 1000 } : {});
    const sections = Array.from({ length: 30 }, (_, index) => ({
      id: 100 + index, section: index + 6, name: index === (weekly ? 1 : 20) ? "3/16 Routing" : `Topic ${index + 1}`,
      modules: [{ id: index + 1, instance: 1, name: "Reading", modname: "url",
        contents: [{ type: "url", fileurl: "https://example.edu" }] }],
    }));
    schoolHandler.respond = (request, response) => {
      if (new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction") === "core_course_get_contents") {
        return response.end(JSON.stringify(sections));
      }
      return request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await signInToSchool(page);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    const entry = page.getByRole("button", { name: "Materials 30" });
    await page.clock.setFixedTime(new Date("2026-03-16T00:01:00+08:00"));
    await entry.click();
    const files = page.getByRole("dialog", { name: "Materials" });
    const heading = (name: string) => files.getByRole("heading", { name, exact: true });
    await expect(heading(weekly ? "Topic 21" : "3/16 Routing")).toBeInViewport({ ratio: 0.95 });
    await expect(heading("Topic 1")).not.toBeInViewport();
    await page.keyboard.press("Escape");
    await page.clock.setFixedTime(new Date("2026-09-01T12:00:00+08:00"));
    await entry.click();
    await expect(heading("Topic 1")).toBeInViewport();
    await heading("Topic 30").scrollIntoViewIfNeeded();
    await expect(heading("Topic 30")).toBeInViewport();
  });
}
