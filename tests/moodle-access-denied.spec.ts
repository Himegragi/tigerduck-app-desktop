import type { RequestListener } from "node:http";
import { withDesktop } from "./fixtures/electron";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Moodle answers an expired token with `accessexception` once and deletes it, then `invalidtoken`.
const scenarios = [
  { name: "once is read again with the same token", errors: ["accessexception"], reads: 2, harvests: 0, updated: true },
  { name: "and then an invalid token renews it", errors: ["accessexception", "invalidtoken"], reads: 3, harvests: 1, updated: true },
  { name: "twice fails without renewing the token", errors: ["accessexception", "accessexception"], reads: 2, harvests: 0, updated: false },
];

for (const { name, errors, reads, harvests, updated } of scenarios) {
  test(`a Moodle read refused for access ${name}`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const course = fakeMoodleCourse();
    const script: string[] = [];
    let asked = 0;
    let harvested = 0;
    schoolHandler.respond = ((request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/mobile-result") harvested++;
      if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
        asked++;
        const errorcode = script.shift();
        if (errorcode) return response.end(JSON.stringify({ errorcode }));
      }
      return course.respond(request, response);
    }) as RequestListener;
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      const panel = page.getByRole("dialog");
      await panel.getByRole("button", { name: /Materials 1/ }).click();
      await expect(panel).toContainText("Section 1");
      const before = { asked, harvested };
      course.state.revision = 2;
      script.push(...errors);
      await page.keyboard.press("Control+r");
      if (updated) await expect(panel).toContainText("Section 2");
      else await expect(panel.locator(".moodle-refresh-note button")).toHaveText("Couldn't refresh");
      expect({ asked: asked - before.asked, harvested: harvested - before.harvested })
        .toEqual({ asked: reads, harvested: harvests });
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}
