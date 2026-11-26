import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

const schoolEvent = "Registration, orientation";
const holiday = "Campus holiday";
const calendarPage = "/p/404-1048-78935.php";
const calendarFile = "/var/file/48/1048/img/calendar.ics";

const schoolCalendar: RequestListener = (request, response) => {
  if (request.url === calendarPage) {
    const [year, month] = new Intl.DateTimeFormat("sv-SE", {
      year: "numeric", month: "2-digit", timeZone: "Asia/Taipei",
    }).format().split("-").map(Number);
    const schoolYear = year - (month >= 8 ? 1911 : 1912);
    response.writeHead(200, { "content-type": "text/html" }).end(
      `<a href="../var/file/48/1048/img/old.ics">${schoolYear - 1} Calendar</a>` +
      `<a href="..${calendarFile}"><span>${schoolYear}</span> Calendar</a>`,
    );
    return;
  }
  if (request.url === calendarFile) {
    response.writeHead(200, { "content-type": "application/octet-stream" }).end([
      "BEGIN:VCALENDAR", "VERSION:2.0",
      "BEGIN:VEVENT", "UID:registration", "SUMMARY;LANGUAGE=en:Registration\\,",
      "  orientation", "DTSTART;VALUE=DATE:20270203", "DTEND;VALUE=DATE:20270205",
      "END:VEVENT",
      "BEGIN:VEVENT", "UID:lecture", "SUMMARY:Taipei evening lecture",
      "DTSTART;TZID=America/New_York:20270204T200000",
      "DTEND:20270205T020000Z", "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"));
    return;
  }
  fakeSchoolLogin()(request, response);
};

const academicCalendar: RequestListener = (request, response) => {
  if (request.url === "/links/ntust-calendar") {
    response.writeHead(307, { location: `https://www.academic.ntust.edu.tw${calendarPage}` }).end();
  } else if (request.url === "/v4/calendar/semesters") {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      revision: 1,
      semesters: [{ code: "1152", start: "2027-02-01", end: "2027-07-31" }],
      holidays: [{ id: 1, name_zh: "校園假日", name_en: holiday, start: "2027-02-04", end: "2027-02-05" }],
    }));
  } else {
    response.writeHead(404).end();
  }
};

async function openCalendar(page: Page) {
  await page.clock.setFixedTime(new Date("2027-01-15T02:00:00Z"));
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = page.getByRole("dialog");
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("the calendar shows school events and holidays on their Taipei dates", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = academicCalendar;
  await openCalendar(page);

  await expect(page.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("heading", { name: "February 2027" })).toBeVisible();
  await page.getByRole("button", { name: /February 1, 2027/ }).click();
  await expect(page.getByText("Start of 115-2")).toBeVisible();
  await page.getByRole("button", { name: /February 3, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toBeVisible();
  await expect(page.getByText(holiday)).toHaveCount(0);

  await page.getByRole("button", { name: /February 4, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toBeVisible();
  await expect(page.getByText(holiday)).toBeVisible();

  await page.getByRole("button", { name: /February 5, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toHaveCount(0);
  await expect(page.getByText(holiday)).toBeVisible();
  await expect(page.getByText("Taipei evening lecture")).toBeVisible();

  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByRole("button", { name: /January 15, 2027/, pressed: true })).toBeVisible();
});
