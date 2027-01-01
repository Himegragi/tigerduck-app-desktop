import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { withDesktop } from "./fixtures/electron";
import { fakeStudentId } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({
  systemLanguages: ["en-US"],
  desktop: async ({ desktopOptions }, use, info) => {
    await withDesktop(use, info, { ...desktopOptions, testKeystore: "unavailable" });
  },
});

test("downloaded materials open and drag offline, scripts are revealed, and sign-out removes the files", { tag: "@mouse-drag" }, async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  // Honest work, 16 to 20 s alone and about 35 s on a loaded machine: some 9 s of it is reopening the
  // course offline, where the app tries each read again after real waits before showing the saved copy.
  test.slow();
  const otherId = "B00015991";
  const options = {
    term: "1142", courseNo: "CS200001", studentIds: [fakeStudentId, otherId],
    extraCourses: [{ courseName: "Algorithms", courseNo: "CS100001", node: "T1", room: "TR-101" }],
  };
  let roster = fakeTimetable("Networks", options);
  const moodle = fakeAssignmentSchool();
  const names = ["notes.pdf", "setup.CMD", "install.sh"];
  const contents = names.map(filename => ({
    type: "file", filename, fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/" + filename,
  }));
  const payload = "course bytes".padEnd(1_000_000, ".");
  const downloads: string[] = [];
  let cancelled = false;
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      downloads.push(url.pathname);
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const form = new URLSearchParams(Buffer.concat(chunks).toString());
      if (url.searchParams.has("token") || request.method !== "POST" || form.get("token") !== "fixture-webservice-token")
        return response.writeHead(403).end();
      if (downloads.length === 1) {
        response.writeHead(200, { "Content-Length": 12 });
        response.write("par");
        response.on("close", () => { cancelled = true; });
        return;
      }
      return response.end(payload);
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: contents.slice(0, 1) },
        { id: 3, instance: 3, name: "Lab", modname: "folder", contents: contents.slice(1) },
      ] }]));
    }
    return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell, BrowserWindow }) => {
    const actions: string[] = [];
    Reflect.set(shell, "materialActions", actions);
    BrowserWindow.getAllWindows()[0].webContents.startDrag = ({ file }) => { actions.push("drag " + file); };
    shell.openPath = async path => { actions.push("open " + path); return ""; };
    shell.showItemInFolder = path => { actions.push("show " + path); };
  });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 3" }).click();
  const actions = () => desktop.evaluate(({ shell }) => Reflect.get(shell, "materialActions") as string[]);
  await page.getByRole("button", { name: "Handout", exact: true }).click();
  const progress = page.getByRole("progressbar", { name: "Handout" });
  await expect(progress).toBeVisible();
  await page.getByRole("button", { name: /Cancel.*Handout/i }).click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Show in folder" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(progress).toHaveAttribute("aria-valuenow", "25");
  await page.getByRole("button", { name: /Cancel.*Handout/i }).click();
  await expect(progress).toHaveCount(0);
  await expect.poll(() => cancelled).toBe(true);
  expect(await actions()).toEqual([]);
  const dragHandout = () => page.evaluate(url =>
    window.tigerDuck.dragCourseFile("1142", "CS200001", url), contents[0].fileurl);
  await dragHandout();
  expect(await actions()).toEqual([]);
  const paths = [];
  for (const [index, label] of ["Handout", ...names.slice(1)].entries()) {
    if (index === 1) await page.getByRole("button", { name: /^Lab/ }).click();
    if (index === 2) {
      await page.keyboard.press("Escape");
      await page.getByRole("searchbox").fill(label);
    }
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect.poll(actions).toHaveLength(index + 1);
    const action = (await actions())[index];
    expect(action.slice(0, 5)).toBe(index === 0 ? "open " : "show ");
    const path = action.slice(5);
    expect(basename(path)).toBe(names[index]);
    expect(await readFile(path, "utf8")).toBe(payload);
    paths.push(path);
  }
  const online = schoolHandler.respond;
  schoolHandler.respond = request => request.socket.destroy();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 3" }).click();
  await page.getByRole("button", { name: "Handout" }).click();
  await expect.poll(actions).toHaveLength(4);
  expect((await actions())[3]).toBe("open " + paths[0]);
  const handout = page.getByRole("button", { name: "Handout" });
  await handout.hover();
  const bounds = (await handout.boundingBox())!;
  await page.mouse.down();
  try {
    await page.mouse.move(bounds.x + bounds.width / 2 + 24, bounds.y + bounds.height / 2, { steps: 8 });
    await expect.poll(actions).toContain("drag " + paths[0]);
  } finally { await page.mouse.up(); }
  expect(await readFile(paths[0], "utf8")).toBe(payload);
  expect(downloads).toHaveLength(4);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  schoolHandler.respond = online;
  async function openHandout(course: RegExp, count: number) {
    await page.getByRole("button", { name: course }).first().click();
    await page.getByRole("button", { name: "Materials 3" }).click();
    await page.getByRole("button", { name: "Handout" }).click();
    await expect.poll(actions).toHaveLength(count);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    return (await actions())[count - 1].slice(5);
  }
  const secondCourse = await openHandout(/^Algorithms/, 6);
  expect(secondCourse).not.toBe(paths[0]);
  paths.push(secondCourse);
  roster = fakeTimetable("Networks", { ...options, selectionCookie: "selection=renewed" });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByRole("button", { name: "Sign in again" }).click();
  await expect(await signInToSchool(page, { studentId: otherId })).toHaveCount(0);
  for (const path of paths) await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
  const settings = await openSettings(desktop, page, "other");
  const cache = settings.getByRole("region", { name: "Moodle materials" });
  const size = cache.getByRole("status");
  await expect(size).toHaveText(/(?:bytes?|kB|B)$/);
  await expect(size).not.toHaveText(/MB$/);
  await settings.close();
  const secondAccount = await openHandout(/^Networks/, 7);
  expect(secondAccount).not.toBe(paths[0]);
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 3" }).click();
  await page.getByRole("button", { name: "Handout" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Show in folder" }).click({ timeout: 5000 });
  await expect.poll(actions).toEqual(expect.arrayContaining(["show " + secondAccount]));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const updated = await openSettings(desktop, page, "other");
  const updatedCache = updated.getByRole("region", { name: "Moodle materials" });
  await expect(updatedCache.getByRole("status")).toHaveText(/^1(?:\.0)? MB$/);
  await updatedCache.getByRole("button", { name: "Clear cache" }).click();
  await expect(updatedCache.getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
  await expect(stat(secondAccount)).rejects.toMatchObject({ code: "ENOENT" });
  await updated.close();
  // Reload the material listing after clearing its metadata and downloaded bytes.
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 3" }).click();
  await expect(page.getByRole("button", { name: "Handout" })).toBeVisible();
  await dragHandout();
  expect(await actions()).toHaveLength(8);
  await page.getByRole("button", { name: "Handout" }).click();
  await expect.poll(actions).toHaveLength(9);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await signOutInSettings(desktop, page);
  await expect.poll(() => stat(secondAccount).then(() => "present", error => error.code)).toBe("ENOENT");
});
