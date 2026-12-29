import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeDeviceRegistration, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { openCourseEditor, fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

async function signInToClassTable(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
}

async function rename(page: Page, from: RegExp, to: string) {
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await openCourseEditor(page.getByRole("table", { name: "Class table" }).getByRole("button", { name: from }).first());
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill(to);
  await editor.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(editor).toBeHidden();
}

test("Essential information is always on and cannot be turned off", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signInToClassTable(page);

  const settings = await openSettings(desktop, page, "tigersync");
  const essential = settings.getByRole("switch", { name: "Essential information", exact: true });
  await expect(essential).toBeChecked();
  await expect(essential).toBeDisabled();
  await expect(essential).toHaveAccessibleDescription("Semester dates, the calendar, and announcements.");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect(settings.getByRole("switch", { name: "Sync course information" })).not.toBeChecked();
  await expect(essential).toBeChecked();
  await expect(essential).toBeDisabled();
});

test("the TigerSync links open the TigerSync, privacy policy and delete account pages", async ({ desktop, page }) => {
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpened", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });
  await skipStartupLogin(page);

  const settings = await openSettings(desktop, page, "tigersync");
  await expect(settings.getByRole("switch", { name: "Essential information", exact: true })).toBeChecked();
  await settings.getByRole("button", { name: "Learn more about TigerSync", exact: true }).click();
  await settings.getByRole("button", { name: "Privacy policy", exact: true }).click();
  await settings.getByRole("button", { name: "Delete account", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpened"))).toEqual([
    "https://tigerduck.app/tigersync",
    "https://tigerduck.app/privacy-policy",
    "https://tigerduck.app/delete-account",
  ]);
});

test("Class table pauses course names and colours together until conflict resolution", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const courseKey = `client:${timetableSemester}:${timetableCourseNo}`;
  const events: string[] = [];
  let revision = 1;
  let color = "#3164b8";
  const aliases = { zh: "Phone Name", en: "Older English alias" };
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (value: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown> : {};
    if (url.pathname === "/v4/devices/register") return json(fakeDeviceRegistration);
    if (url.pathname.endsWith("/preferences")) {
      events.push(`preferences courses:${body.sync_courses} names:${body.sync_course_names} colours:${body.sync_course_colors}`);
      return json({});
    }
    if (url.pathname === "/v4/sync/revision") return json({ revision });
    if (url.pathname === "/v4/sync") return json({
      current_revision: revision, returned_until_revision: revision, has_more: false,
      changes: [{ revision, entity_type: "course_override", entity_id: "course-1", operation: "upsert", payload: {} }],
    });
    if (url.pathname === "/v4/sync/full") return json({
      current_revision: revision,
      // The server asks for the roster on every pass, so a pass that may upload it does.
      roster_requests: [timetableSemester],
      courses: [],
      course_overrides: [{ course_key: courseKey, color_hex: color, custom_names: aliases, custom_names_hlc: { en: 1000000, zh: 2000000 } }],
      assignments: [],
      assignment_overrides: [],
    });
    if (url.pathname === "/v4/sync/courses/upload") {
      events.push("roster upload");
      return json({ accepted_keys: [courseKey] });
    }
    if (decodeURIComponent(url.pathname) === `/v4/sync/courses/${courseKey}/override`) {
      if (typeof body.custom_name === "string" && (body.locale === "zh" || body.locale === "en")) {
        events.push(`name ${body.locale} ${body.custom_name}`);
        aliases[body.locale] = body.custom_name;
      }
      if (typeof body.color_hex === "string") {
        color = body.color_hex;
        events.push("colour " + color);
      }
      return json({ color_hex: color, custom_names: aliases, custom_names_hlc: { en: 1000000, zh: 2000000 }, applied: ["custom_name"] });
    }
    response.writeHead(404).end();
  });

  await signInToClassTable(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /^Phone Name/ }).first()).toBeVisible();
  await expect.poll(() => events).toContain("roster upload");

  await rename(page, /^Phone Name/, "Desktop Name");
  await expect.poll(() => events).toContain("name zh Desktop Name");
  await openCourseEditor(table.getByRole("button", { name: /^Desktop Name/ }).first());
  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect.poll(() => ({ ...aliases })).toEqual({ en: "", zh: "" });
  await expect(table.getByRole("button", { name: /^Software Eng/ })).toHaveCount(3);

  // A Mac can subsequently rename the course in its other locale.
  aliases.en = "After restore";
  revision++;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(table.getByRole("button", { name: /^After restore/ })).toHaveCount(3);

  const settings = await openSettings(desktop, page, "tigersync");
  const content = settings.getByRole("group", { name: "Synced content" });
  await expect(content).toBeVisible();
  await expect(settings.getByRole("switch", { name: /Synced content|Custom course names|Course colours/ })).toHaveCount(0);
  const courses = content.getByRole("switch", { name: "Class table" });
  await courses.click();
  await expect(courses).not.toBeChecked();
  await expect.poll(() => events.at(-1)).toBe("preferences courses:false names:false colours:false");
  const before = events.length;
  aliases.en = "Phone Follow-up";
  color = "#26a269";
  revision++;
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await expect(table.getByRole("button", { name: /^After restore/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");
  await rename(page, /^After restore/, "Held Name");
  await openCourseEditor(table.getByRole("button", { name: /^Held Name/ }).first(), "Edit color");
  const editor = page.getByRole("dialog", { name: "Edit color" });
  await editor.getByLabel("Custom color").fill("#da5514");
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await openSettings(desktop, page, "tigersync");
  await courses.click();
  await expect(settings.getByRole("heading", { name: "Sync conflict", exact: true })).toBeVisible();
  expect(events.slice(before)).toEqual(["preferences courses:true names:true colours:true"]);
  await settings.getByRole("button", { name: "Use local", exact: true }).click();
  await expect.poll(() => events).toContain("name en Held Name");
  await expect.poll(() => events).toContain("colour #da5514");
});
