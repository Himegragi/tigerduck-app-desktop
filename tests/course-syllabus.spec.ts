import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

function readSyllabus(page: Page, semester = timetableSemester, course = timetableCourseNo) {
  return page.evaluate(([term, number]) => window.tigerDuck.getCourseSyllabus(term, number), [semester, course]);
}

test("confirmed empty syllabi are reused only for their course and language", async ({
  page, schoolHandler,
}) => {
  const requests: string[] = [];
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url!, "https://school.test");
    if (url.pathname !== "/querycourse/api/coursedetials") return response.writeHead(404).end();
    const language = url.searchParams.get("language");
    const course = url.searchParams.get("course_no");
    requests.push(`${language}/${course}`);
    if (language === "zh") return response.end(JSON.stringify([{ CourseObject: "運動學" }]));
    if (course === timetableCourseNo) return response.end("[]");
    response.writeHead(500).end(JSON.stringify({ ClassName: "System.IndexOutOfRangeException" }));
  };
  for (const course of [timetableCourseNo, "CS200001"]) {
    expect(await readSyllabus(page, timetableSemester, course)).toBeUndefined();
    expect(await readSyllabus(page, timetableSemester, course)).toBeUndefined();
  }
  await page.evaluate(() => window.tigerDuck.setAppLanguage("zh-Hant"));
  expect(await readSyllabus(page)).toMatchObject({ outline: "運動學" });
  await page.evaluate(() => window.tigerDuck.setAppLanguage("en"));
  expect(await readSyllabus(page)).toBeUndefined();
  expect(requests).toEqual([`en/${timetableCourseNo}`, "en/CS200001", `zh/${timetableCourseNo}`]);
});

test("syllabus callers share a request, retry failures and start cold on relaunch", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  let requests = 0;
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/querycourse/api/coursedetials?")) return response.writeHead(404).end();
    switch (++requests) {
      case 1: return response.writeHead(503).end();
      case 2: return response.end("[null]");
      case 3: return response.end(JSON.stringify([{ CourseObject: "Recovered" }]));
      default: return response.writeHead(503).end();
    }
  };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(readSyllabus(page)).rejects.toThrow();
    expect(requests).toBe(1);
    await expect(readSyllabus(page)).rejects.toThrow();
    expect(requests).toBe(2);
    const answers = await page.evaluate(([term, course]) => Promise.all([
      window.tigerDuck.getCourseSyllabus(term, course),
      window.tigerDuck.getCourseSyllabus(term, course),
    ]), [timetableSemester, timetableCourseNo]);
    expect(answers).toMatchObject([{ outline: "Recovered" }, { outline: "Recovered" }]);
    expect(await readSyllabus(page)).toMatchObject({ outline: "Recovered" });
    expect(requests).toBe(3);
  }, testInfo, desktopOptions);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(readSyllabus(page)).rejects.toThrow();
    expect(requests).toBe(4);
  }, testInfo, desktopOptions);
});

test("switching accounts discards completed and pending syllabus answers", async ({
  page, schoolHandler, backendHandler,
}) => {
  const next = "OTHER-STUDENT";
  const roster = fakeTimetable("Physics", { studentIds: [fakeStudentId, next] });
  backendHandler.respond = withFakeTigerDuckLogin((_req, res) => res.writeHead(404).end());
  const release = Promise.withResolvers<void>();
  let requests = 0;
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url!, "https://school.test");
    if (url.pathname !== "/querycourse/api/coursedetials") return roster(request, response);
    const number = ++requests;
    if (number === 2) await release.promise;
    response.end(JSON.stringify([{ CourseObject: `Answer ${number}` }]));
  };
  const signIn = (id: string) => page.evaluate(([student, password]) =>
    window.tigerDuck.signInToSchool(student, password, false), [id, fakePassword]);
  expect(await signIn(fakeStudentId)).toMatchObject({ ok: true });
  expect(await readSyllabus(page)).toMatchObject({ outline: "Answer 1" });
  const pending = readSyllabus(page, "1222");
  try {
    await expect.poll(() => requests).toBe(2);
    expect(await signIn(next)).toMatchObject({ ok: true });
    expect(await readSyllabus(page)).toMatchObject({ outline: "Answer 3" });
    expect(await readSyllabus(page, "1222")).toMatchObject({ outline: "Answer 4" });
  } finally {
    release.resolve();
  }
  expect(await pending).toBeUndefined();
  expect(await readSyllabus(page, "1222")).toMatchObject({ outline: "Answer 4" });
  expect(requests).toBe(4);
  await page.evaluate(() => window.tigerDuck.signOut());
  expect(await readSyllabus(page)).toMatchObject({ outline: "Answer 5" });
});

test("opens the school syllabus and returns through course details with Escape", async ({
  page, desktop, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Physics", {
    extraCourses: [{ courseNo: "CS200001", courseName: "Networks", node: "T1", room: "TR-101" }],
  });
  let physicsRequests = 0;
  let requestedEmpty = false;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url!, "https://school.test");
    if (url.pathname !== "/querycourse/api/coursedetials") return roster(request, response);
    const query = url.searchParams;
    if (request.method !== "GET" || query.get("semester") !== timetableSemester ||
        query.get("language") !== "en" || request.headers.cookie || request.headers.authorization) {
      return response.writeHead(400).end();
    }
    if (query.get("course_no") === "CS200001") {
      requestedEmpty = true;
      return response.end(JSON.stringify([{ CourseObject: "  ", Instruction_1: 0, CourseURL: "about:blank" }]));
    }
    if (query.get("course_no") !== timetableCourseNo) return response.writeHead(404).end();
    if (++physicsRequests > 1) return response.destroy();
    response.end(JSON.stringify([{ CourseGrading: "Lab reports determine the grade.", CourseObject: "Explore motion.",
      Instruction_1: 75, Instruction_other: "Fieldwork 25%", CourseContent: "Kinematics and forces.",
      CourseTextbook: "Mechanics I", CourseRefbook: "Lab handbook", CourseNote: "Bring a calculator.",
      CoreAbility: "Design an experiment.", CourseURL: "https://physics.example.edu/labs" }]));
  };
  backendHandler.respond = withFakeTigerDuckLogin((_req, res) => res.writeHead(404).end());
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Physics/ }).first().click();
  const panel = page.getByRole("dialog");
  const entry = panel.getByRole("button", { name: /syllabus/i });
  await entry.click({ timeout: 5000 });
  await expect(panel).toContainText("Lab reports determine the grade.");
  await expect(panel).toContainText("Explore motion.");
  await expect(panel).toContainText("75%");
  await expect(panel).toContainText("Fieldwork");
  for (const [heading, body] of [[/content/i, "Kinematics and forces."], [/reference/i, "Lab handbook"],
    [/note/i, "Bring a calculator."], [/objective/i, "Design an experiment."]] as const) {
    await panel.getByText(heading, { exact: true }).click();
    await expect(panel.getByText(body, { exact: false })).toBeVisible();
  }
  await expect(panel.getByText(/Mechanics I/)).toBeVisible();
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await panel.getByRole("link", { name: /website/i }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe("https://physics.example.edu/labs");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAccessibleName("Physics");
  await expect(entry).toBeVisible();
  expect(physicsRequests).toBe(1);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: /^Physics/ }).first().click();
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(panel).toContainText("Explore motion.");
  expect(physicsRequests).toBe(1);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAccessibleName("Physics");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await expect.poll(() => requestedEmpty).toBe(true);
  await expect(panel).toHaveAccessibleName("Networks");
  await expect(entry).toHaveCount(0);
});

test("the syllabus entry stays away while its read fails and returns once it recovers, also from a cold start", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const roster = fakeTimetable("Physics");
  // The second launch signs in from what the first one saved, which needs a keystore on Linux too.
  const options = { ...desktopOptions, testKeystore: "available" as const };
  let requests = 0;
  let failing = true;
  let release = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    if (!request.url?.startsWith("/querycourse/api/coursedetials?")) return roster(request, response);
    requests += 1;
    if (!failing) return response.end(JSON.stringify([{ CourseObject: "Explore motion." }]));
    await release.promise;
    release = Promise.withResolvers<void>();
    response.writeHead(503).end();
  };
  backendHandler.respond = withFakeTigerDuckLogin((_req, res) => res.writeHead(404).end());
  const panelOf = (page: Page) => page.getByRole("dialog", { name: "Physics" });
  const entryOf = (page: Page) => panelOf(page).getByRole("button", { name: /syllabus/i });
  const openPanel = (page: Page) => page.getByRole("button", { name: /^Physics/ }).first().click();
  const closePanel = async (page: Page) => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };

  async function failedOpening(page: Page, request: number) {
    await openPanel(page);
    await expect.poll(() => requests).toBe(request);
    // A second caller shares the held read, so once it hears of the failure the panel has too.
    await page.evaluate(([term, course]) => {
      Reflect.set(window, "sharedSyllabus",
        window.tigerDuck.getCourseSyllabus(term, course).then(() => "read", () => "failed"));
    }, [timetableSemester, timetableCourseNo]);
    // Calls reach the main process in order, so the second caller has joined before the school answers.
    await page.evaluate(() => window.tigerDuck.getLocalization());
    release.resolve();
    expect(await page.evaluate(() => Reflect.get(window, "sharedSyllabus") as Promise<string>)).toBe("failed");
    await expect(panelOf(page)).toBeVisible();
    await expect(entryOf(page)).toHaveCount(0);
    expect(requests).toBe(request);
    await closePanel(page);
  }

  async function readOpening(page: Page, request: number) {
    await openPanel(page);
    await entryOf(page).click();
    await expect(page.getByRole("dialog")).toContainText("Explore motion.");
    expect(requests).toBe(request);
    await page.keyboard.press("Escape");
    await expect(entryOf(page)).toBeVisible();
    await closePanel(page);
  }

  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await failedOpening(page, 1);
    await failedOpening(page, 2);
    failing = false;
    await readOpening(page, 3);
    await readOpening(page, 3);
  }, testInfo, options);
  failing = true;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await failedOpening(page, 4);
    failing = false;
    await readOpening(page, 5);
  }, testInfo, options);
});
