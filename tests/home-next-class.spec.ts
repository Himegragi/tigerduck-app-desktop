import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// 2026-03-02 is a Monday. The fixture course meets on Monday periods 1-2 (08:10-10:00) in IB-301
// and on Sunday period 2 (09:10-10:00) in TR-202.
const monday = "2026-03-02";
const linearAlgebra = { courseNo: "MA1100001", courseName: "Linear Algebra", node: "M3", room: "TR-313" };

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

async function signIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
}

function nextClassCard(page: Page) {
  return page.getByRole("region", { name: "Next class", exact: true });
}

async function reopenHomeAt(page: Page, time: string) {
  await page.clock.setFixedTime(time);
  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
}

test("the Next class card counts down to the next class, then to the end of the running one", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [linearAlgebra] });
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);

  const card = nextClassCard(page);
  await expect(card.getByText("08:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("Software Engineering", { exact: true })).toBeVisible();
  await expect(card.getByText("IB-301", { exact: true })).toBeVisible();
  await expect(card.getByText("Starts in 1h 10m", { exact: true })).toBeVisible();
  await expect(card.getByText("IN CLASS", { exact: true })).toHaveCount(0);

  await reopenHomeAt(page, `${monday}T08:30:00+08:00`);
  await expect(card.getByText("08:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("IN CLASS", { exact: true })).toBeVisible();
  await expect(card.getByText("Ends in 1h 30m", { exact: true })).toBeVisible();

  await reopenHomeAt(page, `${monday}T10:05:00+08:00`);
  await expect(card.getByText("10:20–11:10", { exact: true })).toBeVisible();
  await expect(card.getByText("Linear Algebra", { exact: true })).toBeVisible();
  await expect(card.getByText("TR-313", { exact: true })).toBeVisible();
  await expect(card.getByText("Starts in 15m", { exact: true })).toBeVisible();

  await reopenHomeAt(page, `${monday}T11:09:30+08:00`);
  await expect(card.getByText("IN CLASS", { exact: true })).toBeVisible();
  await expect(card.getByText("Ends in 0m", { exact: true })).toBeVisible();
});
