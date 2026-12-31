import type { ElectronApplication, Locator, Page } from "@playwright/test";
import type { ServerResponse } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test as networkTest } from "./fixtures/network";
import { advanceMainClock, mainClockWaits } from "./fixtures/main-clock";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { transcriptRankingCases } from "./fixtures/transcript-rankings";

// The computer's own pointer can rest over the GPA chart, and Playwright's mouse does not move it.
// Another window closing over the app then reports that pointer to the page, and the chart selects
// the term under it, as Mac's chart does on hover. Leave Playwright's mouse as the only one.
const test = networkTest.extend({
  page: async ({ desktop, page }, use) => {
    await desktop.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.setIgnoreMouseEvents(true);
    });
    await use(page);
  },
});

test.use({ systemLanguages: ["zh-TW"] });

// Mac system red in light appearance.
const lightSystemRed = "rgb(255, 56, 60)";

const chineseCourseHeader = `<tr><td>#</td><td>學期</td><td>課號</td><td>課名</td><td>學分</td>
  <td>成績</td><td>備註</td><td>向度</td><td>遠距</td></tr>`;

const courseHeaderOnly = `
  <div class="box">
    <div class="box-header"><h2>歷年學業成績列表</h2></div>
    <table>${chineseCourseHeader}</table>
  </div>`;

const rankingColumns = `<tr><td>學期</td><td>班排</td><td>系排</td><td>GPA</td>
          <td>累計班排</td><td>累計系排</td><td>累計 GPA</td></tr>`;

const rankingBox = `<div class="box">
      <div class="box-header"><h2>排名資料</h2></div>
      <table>
        ${rankingColumns}
        <tr><td>1142</td><td>2</td><td>5</td><td>4.1</td><td>3</td><td>7</td><td>3.98</td></tr>
      </table>
    </div>`;

async function openScores(page: Page, more = "更多", academic = "學業", scores = "歷年成績") {
  await expect(await signInToSchool(page)).toHaveCount(0);
  return visitScores(page, more, academic, scores);
}

async function visitScores(page: Page, more = "更多", academic = "學業", scores = "歷年成績") {
  const main = page.getByRole("main");
  await page.getByRole("navigation").getByRole("button", { name: more, exact: true }).click();
  await main.getByRole("region", { name: academic, exact: true })
    .getByRole("button", { name: scores, exact: true }).click();
  return main;
}

async function hoverGpaTerm(trend: Locator, term: string) {
  const plot = trend.locator(".score-gpa-plot");
  const bounds = await plot.boundingBox();
  const label = await plot.getByText(term, { exact: true }).boundingBox();
  if (!bounds || !label) throw new Error(`Expected term ${term} to be visible in the GPA plot`);
  const x = Math.max(bounds.x + 1, Math.min(bounds.x + bounds.width - 1, label.x + label.width / 2));
  await trend.page().mouse.move(x, bounds.y + bounds.height / 2);
}

test("after a successful score read the score toolbar tabs from ranking scope to refresh", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["A+"]);

  const main = await openScores(page);
  await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
  const header = main.locator(":scope > header");
  const refresh = header.getByRole("button", { name: "重新整理", exact: true });
  await expect(refresh).toBeEnabled();
  await expect(header.getByRole("button", { name: "同步狀態", exact: true })).toHaveCount(0);
  await header.getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("Tab");
  await expect(refresh).toBeFocused();
});

test("the global class table dot shows the latest score query result without a row timestamp", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["A+"]);
  await page.clock.install();

  const main = await openScores(page);
  await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
  await page.clock.fastForward(150_000);
  await page.getByRole("navigation").getByRole("button", { name: "課表", exact: true }).click();
  await page.getByRole("button", { name: "同步狀態", exact: true }).click();
  const details = page.getByRole("group", { name: "同步狀態" });
  const scoreRow = details.getByText("成績系統", { exact: true }).locator("..");
  await expect(scoreRow.getByRole("definition")).toHaveText("正常");
});

test("Ctrl+R refreshes as soon as the page shows its first scores", async ({ page, backendHandler, schoolHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const answers = [schoolWithGradeRows(["B+"]), schoolWithGradeRows(["A"])];
  let queries = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") queries += 1;
    answers[Math.max(0, queries - 1)](request, response);
  };

  // Presses the keys in the same moment the scores are added to the page, as soon as a student could.
  const pressed = await page.evaluateHandle(() => {
    const presses: { refreshEnabled: boolean }[] = [];
    const observer = new MutationObserver(() => {
      if (![...document.querySelectorAll("td")].some((cell) => cell.textContent === "B+")) return;
      observer.disconnect();
      const refresh = document.querySelector<HTMLButtonElement>("main > header .refresh-button");
      presses.push({ refreshEnabled: refresh?.disabled === false });
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    observer.observe(document, { subtree: true, childList: true });
    return presses;
  });
  const main = await openScores(page);
  await expect.poll(() => pressed.jsonValue()).toEqual([{ refreshEnabled: true }]);
  await expect(main.getByRole("cell", { name: "A", exact: true })).toBeVisible();
  expect(queries).toBe(2);
});

for (const trigger of ["the toolbar button", "Ctrl+R"]) {
  test(`forces a fresh score query with ${trigger} and shows progress`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const transcript = courseHeaderOnly.replace("</table>", `
      <tr><td>1</td><td>1142</td><td>CS101</td><td>程式設計</td><td>3</td>
        <td>B+</td><td></td><td></td><td>否</td></tr></table>`);
    const initial = schoolWithTranscript(transcript);
    let queries = 0;
    schoolHandler.respond = (request, response) => {
      if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") queries += 1;
      initial(request, response);
    };

    const main = await openScores(page);
    const course = main.getByRole("row", { name: /程式設計/ });
    const oldGrade = course.getByRole("cell", { name: "B+", exact: true });
    await expect(oldGrade).toBeVisible();
    expect(queries).toBe(1);

    const releaseTranscript = Promise.withResolvers<void>();
    const updated = schoolWithTranscript(transcript.replace("<td>B+</td>", "<td>A</td>"));
    schoolHandler.respond = (request, response) => {
      if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return updated(request, response);
      queries += 1;
      void releaseTranscript.promise.then(() => updated(request, response));
    };

    const refresh = main.locator(":scope > header").getByRole("button", { name: "重新整理", exact: true });
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations += 1;
    });
    try {
      if (trigger === "Ctrl+R") await page.keyboard.press("Control+R");
      else await refresh.click({ timeout: 5000 });
      await expect.poll(() => queries).toBe(2);
      await expect(refresh).toBeDisabled();
      await expect(refresh).toHaveAttribute("aria-busy", "true");
      await expect(refresh).toHaveAccessibleDescription("從台科大成績入口重新抓取 (Ctrl+R)");
      await expect(oldGrade).toBeVisible();
      await page.keyboard.press("Control+R");
    } finally {
      releaseTranscript.resolve();
    }

    await expect(course.getByRole("cell", { name: "A", exact: true })).toBeVisible();
    await expect(refresh).toBeEnabled();
    expect(queries).toBe(2);
    expect(navigations).toBe(0);
  });
}

test("shows the GPA trend card and latest published GPA above the score cards", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(`${rankingBox}
    ${courseHeaderOnly.replace("</table>", `<tr><td>1</td><td>1142</td><td>CS101</td>
      <td>程式設計</td><td>3</td><td>A</td><td></td><td></td><td>否</td></tr></table>`)}`);

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["GPA 趨勢", "114 學年度 · 第 2 學期"]);
  const chart = trend.getByRole("group", { name: "學期 GPA 趨勢" });
  await expect.soft(chart).toHaveAccessibleDescription("1142 GPA 4.10");
  await expect.soft(chart.getByRole("button")).toHaveCount(0);
  await expect(chart.getByRole("img", { name: "1142 GPA 4.10" })).toBeVisible();
  await expect(trend.getByRole("term").first()).toHaveText("最新 GPA");
  await expect(trend.getByRole("definition").first()).toHaveText("4.10");
});

test("plots published GPA once per term in chronological order, including terms without courses", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const courses = ["1142", "1141", "1131"].map((term, index) => `
    <tr><td>${index + 1}</td><td>${term}</td><td>CS101</td><td>程式設計</td><td>3</td>
      <td>通過</td><td></td><td></td><td>否</td></tr>`).join("");
  schoolHandler.respond = schoolWithTranscript(`
    <div class="box">
      <div class="box-header"><h2>排名資料</h2></div>
      <table>
        ${rankingColumns}
        <tr><td>1142</td><td>2</td><td>5</td><td>4.1</td><td></td><td></td><td></td></tr>
        <tr><td>1131</td><td>6</td><td>9</td><td>3.6</td><td></td><td></td><td></td></tr>
        <tr><td>1141</td><td>3</td><td>8</td><td></td><td></td><td></td><td></td></tr>
        <tr><td>1132</td><td>7</td><td>10</td><td>0</td><td></td><td></td><td></td></tr>
        <tr><td>1131</td><td>5</td><td>7</td><td>3.8</td><td></td><td></td><td></td></tr>
      </table>
    </div>
    ${courseHeaderOnly.replace("</table>", `${courses}</table>`)}`);

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const chart = trend.getByRole("group", { name: "學期 GPA 趨勢" });
  await hoverGpaTerm(trend, "1131");
  await expect.soft(chart.locator(".score-gpa-point").first()).toHaveCSS("width", "14px");
  await expect.soft(chart.locator(".score-gpa-point").last()).toHaveCSS("width", "9px");
  await expect(chart.locator(".score-gpa-selection-line")).toHaveAttribute("x1", "0");
  await expect(chart.locator(".score-gpa-selection-line")).toHaveCSS("stroke-dasharray", "3px, 3px");

  const points = chart.getByRole("img");
  await expect(points).toHaveCount(3);
  const labels = ["1131 GPA 3.60", "1132 GPA 0.00", "1142 GPA 4.10"];
  for (const [index, label] of labels.entries()) {
    await expect(points.nth(index)).toHaveAccessibleName(label);
  }
  const positions = await Promise.all(labels.map(name => chart.getByRole("img", { name }).boundingBox()));
  const [oldest, middle, newest] = positions;
  if (!oldest || !middle || !newest) throw new Error("Expected all three GPA points to be visible");
  expect(oldest.x).toBeLessThan(middle.x);
  expect(middle.x).toBeLessThan(newest.x);
  expect(middle.y).toBeGreaterThan(oldest.y);

  await expect(chart).toHaveAccessibleDescription(labels[0]);
  await expect(trend.getByRole("term")).toHaveText(["學期 GPA（113-上）", "班排", "系排名"]);
  await expect(trend.getByRole("definition")).toHaveText(["3.60", "6", "9"]);
});

const provisionalCourseTable = courseHeaderOnly.replace("</table>", `
  <tr><td>1</td><td>99 1</td><td>CS101</td><td>Earlier graded course</td><td>3</td><td>A+</td><td></td><td></td><td>否</td></tr>
  <tr><td>2</td><td>1142</td><td>CS102</td><td>Fractional credit course</td><td>[2.5]</td><td>ａ－</td><td></td><td></td><td>否</td></tr>
  <tr><td>3</td><td>1142</td><td>CS103</td><td>Failed course</td><td>1</td><td>X</td><td></td><td></td><td>否</td></tr>
  <tr><td>4</td><td>1142</td><td>CS104</td><td>Numeric grade course</td><td>1.5</td><td>77</td><td></td><td></td><td>否</td></tr>
  <tr><td>5</td><td>1142</td><td>CS105</td><td>Exempted course</td><td>9</td><td>A</td><td>學分抵免</td><td></td><td>否</td></tr>
  <tr><td>6</td><td>1142</td><td>CS106</td><td>Withdrawn course</td><td>9</td><td>A</td><td>二次退選</td><td></td><td>否</td></tr>
  <tr><td>7</td><td>1142</td><td>CS107</td><td>Pass only course</td><td>9</td><td>通過</td><td></td><td></td><td>否</td></tr>
  <tr><td>8</td><td>1142</td><td>CS108</td><td>Pending course</td><td>9</td><td>成績未到</td><td></td><td></td><td>否</td></tr>
  <tr><td>9</td><td>1142</td><td>CS109</td><td>Unrecognized grade</td><td>9</td><td>—</td><td></td><td></td><td>否</td></tr>
  <tr><td>10</td><td>1142</td><td>CS110</td><td>Missing credits</td><td>—</td><td>A</td><td></td><td></td><td>否</td></tr>
  <tr><td>11</td><td>1142</td><td>CS111</td><td>Zero credit course</td><td>0</td><td>A</td><td></td><td></td><td>否</td></tr>
  <tr><td>12</td><td>1151</td><td>CS112</td><td>Later graded course</td><td>5</td><td>D</td><td></td><td></td><td>否</td></tr>
  </table>`);

function schoolWithProvisionalTranscript(published = false) {
  return schoolWithTranscript(`
    <div class="box">
      <div class="box-header"><h2>排名資料</h2></div>
      <table>
        ${rankingColumns}
        <tr><td>99 1</td><td>5</td><td>8</td><td>3.30</td><td>5</td><td>8</td><td>3.30</td></tr>
        <tr><td>1142</td><td>2</td><td>5</td><td>${published ? "4.10" : "—"}</td><td>3</td><td>7</td><td>${published ? "3.98" : "3.50"}</td></tr>
        <tr><td>1151</td><td>9</td><td>14</td><td>1.00</td><td>4</td><td>8</td><td>2.40</td></tr>
      </table>
    </div>
    ${provisionalCourseTable}`);
}

for (const { scope, gpa } of [{ scope: "學期", gpa: "2.84" }, { scope: "累積", gpa: "3.39" }]) {
  test(`shows credit-weighted provisional GPA in the ${scope} trend and score card`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    schoolHandler.respond = schoolWithProvisionalTranscript();

    const main = await openScores(page);
    await main.getByRole("radio", { name: scope, exact: true }).check();
    const semester = main.getByRole("region", { name: "114 學年度 · 第 2 學期", exact: true });
    await expect(semester.getByText(`GPA ${gpa} · 暫定`, { exact: true })).toBeVisible();
    await expect(semester.getByText(/^#/)).toHaveCount(0);
    const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
    await hoverGpaTerm(trend, "1142");
    const point = trend.getByRole("img", { name: `1142 GPA ${gpa} · 暫定`, exact: true });
    await expect(point).toHaveCSS("width", "14px");
    await expect(point).toHaveCSS("border-top-width", "2px");
    await expect(trend.getByRole("group", { name: "學期 GPA 趨勢" }))
      .toHaveAccessibleDescription(`1142 GPA ${gpa} · 暫定`);
    await expect(trend.getByText(/· 暫定$/)).toBeVisible();
    await expect(trend.getByRole("definition")).toHaveText([gpa, "—", "—"]);
  });
}

test("replaces provisional GPA with published values in both scopes after a refresh", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithProvisionalTranscript();

  const main = await openScores(page);
  const semester = main.getByRole("region", { name: "114 學年度 · 第 2 學期", exact: true });
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const chart = trend.getByRole("group", { name: "學期 GPA 趨勢" });
  const provisional = chart.getByRole("img", { name: "1142 GPA 2.84 · 暫定", exact: true });
  await expect(provisional).toBeVisible();
  await hoverGpaTerm(trend, "1142");
  schoolHandler.respond = schoolWithProvisionalTranscript(true);
  await main.getByRole("button", { name: "重新整理", exact: true }).click();

  await expect(semester.getByText("GPA 4.10", { exact: true })).toBeVisible();
  await expect(semester.getByText("#2", { exact: true })).toBeVisible();
  await expect(chart).toHaveAccessibleDescription("1142 GPA 4.10");
  await expect(trend.getByRole("definition")).toHaveText(["4.10", "2", "5"]);
  await main.getByRole("radio", { name: "累積", exact: true }).check();
  await expect(semester.getByText("GPA 3.98", { exact: true })).toBeVisible();
  await expect(semester.getByText("#3", { exact: true })).toBeVisible();
  await expect(chart).toHaveAccessibleDescription("1142 GPA 3.98");
  await expect(trend.getByRole("definition")).toHaveText(["3.98", "3", "7"]);
  await expect(main.getByText(/暫定/)).toHaveCount(0);
});

test("opens only the newest semester by default and lets students toggle each header", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithCourseRows([
    { term: "1132", grade: "B" }, { term: "1142", grade: "A" }, { term: "1141", grade: "C" },
  ]);

  const main = await openScores(page);
  const latest = main.getByRole("region", { name: "114 學年度 · 第 2 學期" });
  const older = main.getByRole("region", { name: "114 學年度 · 第 1 學期" });
  const oldest = main.getByRole("region", { name: "113 學年度 · 第 2 學期" });
  await expect(latest.getByRole("table")).toBeVisible();
  await expect(main.getByRole("table")).toHaveCount(1);

  const olderHeader = older.getByRole("button", { name: "114 學年度 · 第 1 學期", expanded: false });
  await expect(olderHeader).toBeVisible();
  await expect(oldest.getByRole("button", { expanded: false })).toBeVisible();
  await olderHeader.click();
  await expect(older.getByRole("row", { name: /Course 3/ })).toBeVisible();
  await expect(latest.getByRole("table")).toBeVisible();
  await expect(oldest.getByRole("table")).toBeHidden();

  await older.getByRole("button", { expanded: true }).press("Space");
  await expect(older.getByRole("table")).toBeHidden();
  await expect(olderHeader).toBeVisible();

  await latest.getByRole("button", { expanded: true }).click();
  await expect(main.getByRole("table")).toHaveCount(0);
  await expect(latest.getByRole("button", { expanded: false })).toBeVisible();
});

test("keeps the previous newest semester expanded when a refresh adds a new term", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const initialCourses = [{ term: "1141", grade: "B" }, { term: "1142", grade: "A" }];
  schoolHandler.respond = schoolWithCourseRows(initialCourses);

  const main = await openScores(page);
  const older = main.getByRole("region", { name: "114 學年度 · 第 1 學期" });
  const previousNewest = main.getByRole("region", { name: "114 學年度 · 第 2 學期" });
  const newest = main.getByRole("region", { name: "115 學年度 · 第 1 學期" });
  await expect(previousNewest.getByRole("table")).toBeVisible();
  await expect(older.getByRole("button", { expanded: false })).toBeVisible();

  schoolHandler.respond = schoolWithCourseRows([...initialCourses, { term: "1151", grade: "A+" }]);
  await main.getByRole("button", { name: "重新整理", exact: true }).click();

  await expect(newest.getByRole("table")).toBeVisible();
  await expect(previousNewest.getByRole("table")).toBeVisible();
  await expect(older.getByRole("button", { expanded: false })).toBeVisible();
});

test("shows the school GPA and class rank in the matching semester card", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(`
      ${rankingBox}
      <div class="box">
        <div class="box-header"><h2>歷年學業成績列表</h2></div>
        <table>
          <tr><td>1</td><td>1142</td><td>CS101</td><td>程式設計</td><td>3</td>
            <td>A</td><td></td><td></td><td>否</td></tr>
          <tr><td>2</td><td>1141</td><td>CS100</td><td>計算機概論</td><td>3</td>
            <td>A</td><td></td><td></td><td>否</td></tr>
        </table>
      </div>`);

  const main = await openScores(page);
  const latest = main.getByRole("region", { name: "114 學年度 · 第 2 學期" });
  const older = main.getByRole("region", { name: "114 學年度 · 第 1 學期" });
  await expect(latest.getByText("GPA 4.10", { exact: true })).toBeVisible();
  await expect(latest.getByText("#2", { exact: true })).toBeVisible();
  await expect(latest.getByText(/^(?:#|GPA )/)).toHaveText(["GPA 4.10", "#2"]);
  await older.getByRole("button").click();
  await expect(older.getByRole("table")).toBeVisible();
});

test("shows semester statistics only for GPA-trend-eligible terms", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const courseRows = ["1142", "1141", "1132"].map((term, index) => `
      <tr><td>${index + 1}</td><td>${term}</td><td>CS101</td><td>程式設計</td><td>3</td>
        <td>通過</td><td></td><td></td><td>否</td></tr>`).join("");
  schoolHandler.respond = schoolWithTranscript(`
      <div class="box">
        <div class="box-header"><h2>排名資料</h2></div>
        <table>
          ${rankingColumns}
          <tr><td>1142</td><td></td><td>8</td><td>0</td><td>3</td><td>7</td><td>3.98</td></tr>
          <tr><td>1141</td><td>4</td><td>8</td><td>&nbsp;</td><td>3</td><td>7</td><td>3.98</td></tr>
          <tr><td>1132</td><td>—</td><td>8</td><td>0x4</td><td>3</td><td>7</td><td>3.98</td></tr>
        </table>
      </div>
      <div class="box">
        <div class="box-header"><h2>歷年學業成績列表</h2></div>
        <table>${courseRows}</table>
      </div>`);

  const main = await openScores(page);
  const gpaOnly = main.getByRole("region", { name: "114 學年度 · 第 2 學期" });
  const rankOnly = main.getByRole("region", { name: "114 學年度 · 第 1 學期" });
  await expect(gpaOnly.getByText("GPA 0.00", { exact: true })).toBeVisible();
  await expect(rankOnly.getByText("#4", { exact: true })).toHaveCount(0);
  const stats = main.getByRole("region", { name: /學年度/ }).getByText(/^(?:#|GPA )/);
  await expect(stats).toHaveText(["GPA 0.00"]);
  await main.getByRole("radio", { name: "累積", exact: true }).check();
  await expect(stats).toHaveText(["GPA 3.98", "#3"]);
  await main.getByRole("button", { name: "113 學年度 · 第 2 學期" }).click();
  await expect(main.getByRole("table", { name: "113 學年度 · 第 2 學期" })).toBeVisible();
});

test("switches every score card between semester and cumulative rankings and resets on reopen", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const courseRows = ["1142", "1141"].map((term, index) => `
    <tr><td>${index + 1}</td><td>${term}</td><td>CS101</td><td>程式設計</td><td>3</td>
      <td>A</td><td></td><td></td><td>否</td></tr>`).join("");
  schoolHandler.respond = schoolWithTranscript(`
    <div class="box">
      <div class="box-header"><h2>排名資料</h2></div>
      <table>
        ${rankingColumns}
        <tr><td>1142</td><td>2</td><td>5</td><td>4.1</td><td>3</td><td>7</td><td>3.98</td></tr>
        <tr><td>1141</td><td>6</td><td>8</td><td>3.85</td><td>—</td><td>10</td><td>3.92</td></tr>
      </table>
    </div>
    ${courseHeaderOnly.replace("</table>", `${courseRows}</table>`)}`);

  const main = await openScores(page);
  const scope = main.locator(":scope > header").getByRole("radiogroup", { name: "排名範圍" });
  const semester = scope.getByRole("radio", { name: "學期", exact: true });
  const cumulative = scope.getByRole("radio", { name: "累積", exact: true });
  const stats = main.getByRole("region", { name: /學年度/ }).getByText(/^(?:#|GPA )/);
  const semesterStats = ["GPA 4.10", "#2", "GPA 3.85", "#6"];
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const points = trend.getByRole("img");

  await expect(scope).toBeVisible();
  await expect(scope).toHaveAccessibleDescription("在學期排名與累計排名之間切換");
  await expect(semester).toBeChecked();
  await expect(stats).toHaveText(semesterStats);
  await expect(points).toHaveCount(2);
  await expect(points.nth(0)).toHaveAccessibleName("1141 GPA 3.85");
  await expect(points.nth(1)).toHaveAccessibleName("1142 GPA 4.10");

  await cumulative.click();
  await expect(cumulative).toBeChecked();
  await expect(stats).toHaveText(["GPA 3.98", "#3", "GPA 3.92"]);
  await expect(points).toHaveCount(2);
  await expect(points.nth(0)).toHaveAccessibleName("1141 GPA 3.92");
  await expect(points.nth(1)).toHaveAccessibleName("1142 GPA 3.98");
  await expect(trend.getByRole("definition")).toHaveText(["3.98", "3", "7"]);
  await semester.click();
  await expect(stats).toHaveText(semesterStats);
  await expect(points.nth(1)).toHaveAccessibleName("1142 GPA 4.10");

  await cumulative.click();
  await reopenScores(main);
  await expect(semester).toBeChecked();
  await expect(stats).toHaveText(semesterStats);
});

test("omits a term without published semester GPA or eligible grades from both trends", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(`
    ${rankingBox.replace("<td>4.1</td>", "<td>—</td>").replace("</table>", `
      <tr><td>1141</td><td>4</td><td>8</td><td>3.6</td><td>5</td><td>9</td><td>3.5</td></tr>
      </table>`)}
    ${courseHeaderOnly.replace("</table>", `<tr><td>1</td><td>1142</td><td>CS101</td>
      <td>程式設計</td><td>3</td><td>通過</td><td></td><td></td><td>否</td></tr></table>`)}`);

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const points = trend.getByRole("img");
  await expect(main.getByRole("cell", { name: "程式設計", exact: false })).toBeVisible();
  await expect(points).toHaveAccessibleName("1141 GPA 3.60");
  await main.getByRole("radio", { name: "累積", exact: true }).click();
  await expect(points).toHaveCount(1);
  await expect(points).toHaveAccessibleName("1141 GPA 3.50");
  await main.getByRole("radio", { name: "學期", exact: true }).click();
  await expect(points).toHaveAccessibleName("1141 GPA 3.60");
  await expect(main.getByRole("cell", { name: "程式設計", exact: false })).toBeVisible();
});

for (const { language, more, academic, scores, title } of [
  { language: "zh-TW", more: "更多", academic: "學業", scores: "歷年成績", title: "學業紀錄" },
  { language: "en-US", more: "More", academic: "Academic", scores: "Scores", title: "Academic record" },
]) {
  test.describe(language, () => {
    test.use({ systemLanguages: [language] });

    test("keeps the score navigation label and shows the academic record heading", async ({
      page, backendHandler, schoolHandler,
    }) => {
      backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
      const school = fakeSchoolLogin();
      schoolHandler.respond = (request, response) => {
        if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(courseHeaderOnly);
      };

      const main = await openScores(page, more, academic, scores);
      await expect(main.getByRole("heading", { level: 1 })).toHaveText(title);
    });
  });
}

test("keeps the GPA trend visible for a scope with ranks but no plottable GPA", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(`${rankingBox.replace("<td>3.98</td>", "<td></td>")}
    ${courseHeaderOnly.replace("</table>", `<tr><td>1</td><td>1142</td><td>CS101</td>
      <td>程式設計</td><td>3</td><td>A</td><td></td><td></td><td>否</td></tr></table>`)}`);

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  await expect(trend.getByRole("img", { name: "1142 GPA 4.10", exact: true })).toBeVisible();
  await main.getByRole("radio", { name: "累積", exact: true }).check();
  const chart = trend.getByRole("group", { name: "學期 GPA 趨勢" });
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAccessibleDescription("未選擇學期");
  await expect(chart.getByText("4.3", { exact: true })).toBeVisible();
  await expect(chart.locator(".score-gpa-point")).toHaveCount(0);
  await expect(chart.getByText("1142", { exact: true })).toBeVisible();
  await expect(trend.getByRole("term")).toHaveText(["最新 GPA", "班排", "系排名"]);
  await expect(trend.getByRole("definition")).toHaveText(["—", "3", "7"]);
  const semester = main.getByRole("region", { name: "114 學年度 · 第 2 學期", exact: true });
  await expect(semester.getByText("#3", { exact: true })).toBeVisible();
  await expect(semester.getByText(/^GPA /)).toHaveCount(0);
});

test("hides the GPA trend when the report has only ineligible rankings", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(rankingBox
    .replace("<td>4.1</td>", "<td></td>")
    .replace("<td>3.98</td>", "<td></td>"));

  const main = await openScores(page);
  await expect(main.getByText(/^已快取於/)).toBeVisible();
  await expect(main.getByText("尚無成績資料", { exact: true })).toHaveCount(0);
  await expect(main.getByRole("alert")).toHaveCount(0);
  await expect(main.getByRole("region", { name: /學年度/ })).toHaveCount(0);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  await expect(trend).toHaveCount(0);
});

test("defaults the GPA summary to the latest eligible term without cumulative GPA", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(rankingBox.replace("<td>3.98</td>", "<td></td>")
    .replace("</table>", `
      <tr><td>1141</td><td>4</td><td>8</td><td>3.6</td><td>5</td><td>9</td><td>3.5</td></tr>
      </table>`));

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  await expect(trend.getByRole("definition")).toHaveText(["4.10", "2", "5"]);
  await main.getByRole("radio", { name: "累積", exact: true }).check();
  await expect(trend.getByRole("term")).toHaveText(["最新 GPA", "班排", "系排名"]);
  await expect(trend.getByRole("definition")).toHaveText(["—", "3", "7"]);
  const chart = trend.getByRole("group", { name: "學期 GPA 趨勢" });
  await expect(chart).toHaveAccessibleDescription("未選擇學期");
  await expect(chart.getByRole("img", { name: "1141 GPA 3.50" })).toHaveCSS("width", "9px");
  await expect(chart.locator(".score-gpa-selection-line")).toHaveCount(0);
});

test("selects eligible terms on hover and retains a missing GPA selection across scopes", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(rankingBox.replace("</table>", `
    <tr><td>1132</td><td>6</td><td>9</td><td>3.60</td><td>5</td><td>8</td><td>3.70</td></tr>
    <tr><td>1141</td><td>4</td><td>6</td><td>3.80</td><td>3</td><td>7</td><td></td></tr>
    </table>`));

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const semester = main.getByRole("radio", { name: "學期", exact: true });
  const cumulative = main.getByRole("radio", { name: "累積", exact: true });
  const summaryTitle = trend.getByRole("term").first();
  const summaryValues = trend.getByRole("definition");

  const chart = trend.getByRole("group", { name: "學期 GPA 趨勢" });
  await hoverGpaTerm(trend, "1141");
  await expect(summaryTitle).toHaveText("學期 GPA（114-上）");
  await cumulative.check();
  await expect(summaryTitle).toHaveText("學期 GPA（114-上）");
  await expect(summaryValues).toHaveText(["—", "3", "7"]);
  await expect(chart).toHaveAccessibleDescription("未選擇學期");
  await expect(chart.locator(".score-gpa-selection-line")).toHaveCount(0);
  await expect.soft(chart.getByText("1141", { exact: true })).toHaveCSS("text-decoration-line", "none");

  await hoverGpaTerm(trend, "1132");
  await expect(summaryValues).toHaveText(["3.70", "5", "8"]);
  await hoverGpaTerm(trend, "1141");
  await expect(summaryValues).toHaveText(["—", "3", "7"]);
  await semester.check();
  await expect(summaryValues).toHaveText(["3.80", "4", "6"]);
});

test("selects from the GPA chart labels and tracks a drag beyond the chart edges", { tag: "@mouse-drag" }, async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(rankingBox.replace("</table>", `
    <tr><td>1132</td><td>6</td><td>9</td><td>3.60</td><td>5</td><td>8</td><td>3.70</td></tr>
    <tr><td>1141</td><td>4</td><td>6</td><td>3.80</td><td>3</td><td>7</td><td>3.90</td></tr>
    </table>`));

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const gpa = trend.getByRole("definition").first();
  await hoverGpaTerm(trend, "1141");
  await expect(gpa).toHaveText("3.80");
  const plot = await trend.locator(".score-gpa-plot").boundingBox();
  const chart = await trend.getByRole("group", { name: "學期 GPA 趨勢" }).boundingBox();
  if (!plot || !chart) throw new Error("Expected a visible GPA chart and plot");
  const latestLabel = trend.getByText("1142", { exact: true });
  await latestLabel.hover({ force: true });
  await expect(gpa).toHaveText("4.10");
  await page.mouse.down();
  try {
    await page.mouse.move(chart.x - 5, plot.y + plot.height / 2);
    await expect(gpa).toHaveText("3.60");
    await page.mouse.move(chart.x + chart.width + 5, plot.y + plot.height / 2);
    await expect(gpa).toHaveText("4.10");
  } finally {
    await page.mouse.up();
  }
  await trend.locator(".score-gpa-axis span").nth(1).hover();
  await expect(gpa).toHaveText("3.60");
  await page.mouse.move(plot.x + plot.width + 5, plot.y + plot.height / 2);
  await expect(gpa).toHaveText("4.10");
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`updates the GPA summary for selection and scope with motion preference ${reducedMotion}`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    schoolHandler.respond = schoolWithTranscript(rankingBox.replace("</table>", `
      <tr><td>1141</td><td>4</td><td>8</td><td>3.60</td><td>5</td><td>9</td><td>3.50</td></tr>
      </table>`));
    await page.emulateMedia({ reducedMotion });

    const main = await openScores(page);
    const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
    const gpa = trend.getByRole("definition").first();
    const title = trend.getByRole("term").first();
    await expect(title).toHaveText("最新 GPA");
    await expect(gpa).toHaveText("4.10");
    for (const [value, change] of [
      ["3.60", () => hoverGpaTerm(trend, "1141")],
      ["3.50", () => main.getByRole("radio", { name: "累積", exact: true }).check()],
    ] as const) {
      const observesAnimation = page.waitForFunction(value => {
        const summary = document.querySelector(".score-gpa-summary");
        const gpa = summary?.querySelector("dd");
        const title = summary?.querySelector("dt");
        return gpa?.textContent === value && title && {
          title: title.getAnimations().length > 0,
          gpa: gpa.getAnimations().length > 0,
        };
      }, value, { timeout: 3000 });
      const [animations] = await Promise.all([observesAnimation, change()]);
      const animate = reducedMotion === "no-preference";
      expect(await animations.jsonValue()).toEqual({ title: animate, gpa: animate });
      await animations.dispose();
      await expect(title).toHaveText("學期 GPA（114-上）");
      await expect(gpa).toHaveText(value);
    }
  });
}

test("clears a GPA trend selection when a refresh removes its term", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const bothTerms = schoolWithTranscript(rankingBox.replace("</table>", `
    <tr><td>1141</td><td>4</td><td>8</td><td>3.60</td><td>5</td><td>9</td><td>3.50</td></tr>
    </table>`));
  schoolHandler.respond = bothTerms;

  const main = await openScores(page);
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  const older = trend.getByRole("img", { name: "1141 GPA 3.60", exact: true });
  const summaryTitle = trend.getByRole("term").first();
  await hoverGpaTerm(trend, "1141");
  await expect(summaryTitle).toHaveText("學期 GPA（114-上）");

  const refresh = main.getByRole("button", { name: "重新整理", exact: true });
  schoolHandler.respond = schoolWithTranscript(rankingBox);
  await refresh.click();
  await expect(older).toHaveCount(0);
  await expect(summaryTitle).toHaveText("最新 GPA");

  schoolHandler.respond = bothTerms;
  await refresh.click();
  await expect(older).toBeVisible();
  await expect(summaryTitle).toHaveText("最新 GPA");
  await expect(trend.getByRole("definition")).toHaveText(["4.10", "2", "5"]);
  await expect(older).toHaveCSS("width", "9px");
});

test("bridges missing published GPA with a monotone line and keeps provisional dashes adjacent", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const rankings = [
    ["1112", "3.10", "3.10"],
    ["1121", "3.20", "3.20"],
    ["1122", "3.80", ""],
    ["1131", "3.60", "3.55"],
    ["1132", "3.80", ""],
    ["1151", "4.10", "3.98"],
  ].map(([term, semester, cumulative]) =>
    `<tr><td>${term}</td><td></td><td></td><td>${semester}</td><td></td><td></td><td>${cumulative}</td></tr>`
  ).join("");
  const courses = ["1141", "1142"].map((term, index) => `
    <tr><td>${index + 1}</td><td>${term}</td><td>CS101</td><td>程式設計</td><td>3</td>
      <td>A</td><td></td><td></td><td>否</td></tr>`).join("");
  schoolHandler.respond = schoolWithTranscript(`
    <div class="box">
      <div class="box-header"><h2>排名資料</h2></div>
      <table>${rankingColumns}${rankings}</table>
    </div>
    ${courseHeaderOnly.replace("</table>", `${courses}</table>`)}`);

  const main = await openScores(page);
  await main.getByRole("radio", { name: "累積", exact: true }).check();
  const trend = main.getByRole("region", { name: "GPA 趨勢", exact: true });
  await expect(trend.getByRole("img", { name: "1131 GPA 3.55", exact: true })).toBeVisible();
  await expect(trend.getByText("1122", { exact: true })).toBeVisible();
  const paths = trend.locator("svg path.score-gpa-line");
  const runs = await paths.evaluateAll((elements: SVGPathElement[]) => elements.map(path => {
    const length = path.getTotalLength();
    const samples = Array.from({ length: 65 }, (_, index) => path.getPointAtLength(length * index / 64).y);
    return {
      from: Math.round(path.getPointAtLength(0).x),
      to: Math.round(path.getPointAtLength(length).x),
      dashed: path.hasAttribute("stroke-dasharray"),
      monotone: samples.every((y, index) => index === 0 || y <= samples[index - 1] + 0.001),
    };
  }));
  expect(runs).toEqual([
    { from: 0, to: 43, dashed: false, monotone: true }, // 1112–1131, through the gap at 1122
    { from: 71, to: 86, dashed: true, monotone: true }, // 1141–1142, with no dash from missing 1132
  ]);
});

test("explains an empty academic record without showing score cards or a GPA trend", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(
    '<ul class="navbar-right"><li><a class="nav-link">Test Student</a></li></ul>',
  );

  const main = await openScores(page);
  await expect(main.getByText("尚無成績資料", { exact: true })).toBeVisible();
  await expect(main.getByText("按重新整理 (Ctrl+R) 從台科大成績入口抓取成績單。", { exact: true })).toBeVisible();
  await expect(main.getByRole("region", { name: /學年度/ })).toHaveCount(0);
  await expect(main.getByRole("table")).toHaveCount(0);
  await expect(main.getByRole("region", { name: "GPA 趨勢", exact: true })).toHaveCount(0);
});

test("shows a loading spinner during a cached empty score refresh and restores the explanation after failure", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = schoolWithTranscript(
    '<ul class="navbar-right"><li><a class="nav-link">Test Student</a></li></ul>',
  );
  schoolHandler.respond = school;

  const main = await openScores(page);
  const empty = main.getByRole("heading", { name: "尚無成績資料", exact: true });
  const hint = main.getByText("按重新整理 (Ctrl+R) 從台科大成績入口抓取成績單。", { exact: true });
  const refresh = main.getByRole("button", { name: "重新整理", exact: true });
  const loading = main.getByRole("progressbar", { name: "學業紀錄", exact: true });
  await expect(empty).toBeVisible();

  const requested = Promise.withResolvers<void>();
  const releaseTranscript = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
    requested.resolve();
    await releaseTranscript.promise;
    response.writeHead(503).end();
  };

  try {
    await refresh.click();
    await requested.promise;
    await expect(loading).toBeVisible();
    await expect(empty).toHaveCount(0);
    await expect(hint).toHaveCount(0);
  } finally {
    releaseTranscript.resolve();
  }

  await expect(main.getByRole("alert")).toHaveText("無法解析成績資料。");
  await expect(loading).toHaveCount(0);
  await expect(empty).toBeVisible();
  await expect(hint).toBeVisible();
  await expect(main.getByRole("region", { name: "GPA 趨勢", exact: true })).toHaveCount(0);
});

for (const { description, body, parseError, hasGpa } of [
  { description: "a header-only course table", body: courseHeaderOnly, parseError: true },
  ...transcriptRankingCases,
  {
    description: "a student name alone",
    body: '<ul class="navbar-right"><li><a class="nav-link">Test Student</a></li></ul>',
    parseError: false,
  },
  {
    description: "a current term alone",
    body: '<div class="alert-info">期末評量時間 1142</div>',
    parseError: false,
  },
  {
    description: "a nonzero credit summary alone",
    body: `<section id="DataTables_Table_0_info"><table>
      <tr><th></th><th>實體</th><th>遠距</th><th>學分</th></tr>
      <tr><td>已實得學分數</td><td>3.5</td><td>0</td><td>3.5</td></tr>
    </table></section>`,
    parseError: false,
  },
  {
    description: "navigation links, incomplete rankings, and a zero credit summary",
    body: `
      <ul class="navbar-right"><li><a class="nav-link">登出</a><a class="nav-link">English</a></li></ul>
      <div class="box">
        <div class="box-header"><h2>排名資料</h2></div>
        <table>
          ${rankingColumns}
          <tr><td>1142</td><td>2</td></tr>
        </table>
      </div>
      <div id="DataTables_Table_0_info"><table>
        <tr><th></th><th>實體</th><th>遠距</th><th>學分</th></tr>
        <tr><td>合計</td><td>0</td><td>—</td><td>0.0</td></tr>
      </table></div>`,
    parseError: true,
  },
]) {
  test(`score transcript validity for ${description}`, async ({ page, backendHandler, schoolHandler }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const school = fakeSchoolLogin();
    let requests = 0;
    schoolHandler.respond = (request, response) => {
      if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
      requests += 1;
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    };

    const main = await openScores(page);
    const alert = main.getByRole("alert");
    if (parseError) {
      await expect(alert).toHaveText("無法解析成績資料。");
    } else if (hasGpa) {
      await expect(main.getByRole("region", { name: "GPA 趨勢" })
        .getByRole("img", { name: "1142 GPA 4.12" })).toBeVisible();
      await expect(alert).toHaveCount(0);
    } else {
      await expect(main.getByText("尚無成績資料", { exact: true })).toBeVisible();
      await expect(alert).toHaveCount(0);
    }
    await expect(main.getByRole("progressbar")).toHaveCount(0);
    await expect(main.getByRole("table")).toHaveCount(0);
    expect(requests).toBe(1);
  });
}

test("shows course codes and nonempty remarks beneath course names in newest semester order", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchoolLogin();
  let transcriptRequested = false;
  const releaseTranscript = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
    transcriptRequested = true;
    await releaseTranscript.promise;
    // The score portal uses separate boxes for rankings and course history, with nine columns in the latter.
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`
      <div class="box">
        <div class="box-header"><h2>排名資料</h2></div>
        <table><tr><td>1142</td><td>1</td><td>1</td><td>4.3</td></tr></table>
      </div>
      <div class="box">
        <div class="box-header"><h2>歷年學業成績列表</h2></div>
        <table>
          <thead><tr><th>#</th><th>學期</th><th>課號</th><th>課名</th><th>學分</th>
            <th>成績</th><th>備註</th><th>向度</th><th>遠距</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>1131</td><td>CS3001301</td><td>演算法</td><td>3.0</td>
              <td>B+</td><td></td><td></td><td>否</td></tr>
            <tr><td>2</td><td>1142</td><td>GE3001301</td><td><a>藝術與人生</a></td><td>[0.5]</td>
              <td>A</td><td>跨校選修</td><td>C</td><td>否</td></tr>
            <tr><td>3</td><td>1142</td><td>CC1011301</td><td>校定英文能力檢測</td><td>&nbsp;</td>
              <td>通過</td><td>&nbsp;</td><td></td><td>否</td></tr>
          </tbody>
        </table>
      </div>`);
  };

  const main = page.getByRole("main");
  const loading = main.getByRole("progressbar");
  const tables = main.getByRole("table");
  try {
    await openScores(page);
    await expect.poll(() => transcriptRequested).toBe(true);
    await expect(loading).toBeVisible();
    await expect(tables).toHaveCount(0);
    releaseTranscript.resolve();

    await expect(main.getByRole("region", { name: /學年度/ }).getByRole("heading", { level: 2 })).toHaveText([
      "114 學年度 · 第 2 學期", "113 學年度 · 第 1 學期",
    ]);
    await expect(tables.nth(0).getByRole("columnheader")).toHaveText(["課程", "學分", "成績"]);
    await expect(tables.nth(0).getByRole("row", { name: /藝術與人生/ }).getByRole("cell"))
      .toHaveText([/^藝術與人生\nGE3001301[ \n]跨校選修$/, "0.5", "A"], { useInnerText: true });
    await expect(tables.nth(0).getByRole("row", { name: /校定英文能力檢測/ }).getByRole("cell"))
      .toHaveText([/^校定英文能力檢測\nCC1011301$/, "—", "通過"], { useInnerText: true });
    await main.getByRole("button", { name: "113 學年度 · 第 1 學期" }).click();
    await expect(tables.nth(1).getByRole("row", { name: /演算法/ }).getByRole("cell"))
      .toHaveText([/^演算法\nCS3001301$/, "3", "B+"], { useInnerText: true });
    await expect(loading).toBeHidden();
  } finally {
    releaseTranscript.resolve();
  }
});

test("a long course remark truncates to one line and stays accessible", async ({ page, backendHandler, schoolHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const remark = "經系所審核後確認此課程採計跨校選修學分。".repeat(12);
  schoolHandler.respond = schoolWithTranscript(courseHeaderOnly.replace("</table>", `
    <tr><td>1</td><td>1142</td><td>CS101</td><td>程式設計</td><td>3</td>
      <td>A</td><td>${remark}</td><td></td><td>否</td></tr>
    <tr><td>2</td><td>1142</td><td>CS102</td><td>資料結構</td><td>3</td>
      <td>A</td><td>跨校選修</td><td></td><td>否</td></tr></table>`));

  const main = await openScores(page);
  const longRemarkCell = main.getByRole("cell", { name: /程式設計/ });
  const shortRemarkCell = main.getByRole("cell", { name: /資料結構/ });
  await expect(longRemarkCell).toBeVisible();
  const singleLineHeight = await shortRemarkCell.evaluate(cell => cell.getBoundingClientRect().height);
  const longRemarkHeight = await longRemarkCell.evaluate(cell => cell.getBoundingClientRect().height);
  expect(Math.abs(longRemarkHeight - singleLineHeight)).toBeLessThan(1);

  const remarkText = longRemarkCell.getByText(remark, { exact: true });
  expect(await remarkText.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(remarkText).toHaveCSS("text-overflow", "ellipsis");
  await expect(longRemarkCell).toHaveAccessibleName(`程式設計 CS101 ${remark}`);
});

async function setMainClock(desktop: ElectronApplication, time: number) {
  await desktop.evaluate((_electron, now) => { Date.now = () => now; }, time);
}

async function reopenScores(main: Locator) {
  await main.getByRole("button", { name: "返回", exact: true }).click();
  await main.getByRole("region", { name: "學業", exact: true })
    .getByRole("button", { name: "歷年成績", exact: true }).click();
}

function schoolWithTranscript(html: string): ReturnType<typeof fakeSchoolLogin> {
  const school = fakeSchoolLogin();
  return (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  };
}

for (const { behavior, terms, check } of [
  {
    behavior: "combine canonically equivalent terms",
    terms: ["11e\u03012", "11é2"],
    check: async (main: Locator) => {
      await expect(main.getByRole("table")).toHaveText([/Course 1.*Course 2/s]);
    },
  },
  {
    behavior: "order summer term spellings by case",
    terms: ["114H", "114h"],
    check: async (main: Locator) => {
      await expect(main.getByRole("region", { name: /學年度/ }).getByRole("heading", { level: 2 })).toHaveText([
        "114 學年度 · 第 h 學期", "114 學年度 · 第 H 學期",
      ]);
    },
  },
  {
    behavior: "format a term heading with four graphemes",
    terms: ["11🙂2"],
    check: async (main: Locator) => {
      await expect(main.getByRole("region", { name: /學年度/ }).getByRole("heading", { level: 2 }))
        .toHaveText("11🙂 學年度 · 第 2 學期");
    },
  },
]) {
  test(`semester cards ${behavior}`, async ({ page, backendHandler, schoolHandler }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    schoolHandler.respond = schoolWithCourseRows(terms.map((term) => ({ term, grade: "A" })));

    await check(await openScores(page));
  });
}

function schoolWithTranscriptRows(courses: {
  index: string;
  term: string;
  code: string;
  name: string;
  credits: string;
  grade: string;
  remote: string;
}[]) {
  const rows = courses.map(({ index, term, code, name, credits, grade, remote }) => `
    <tr><td>${index}</td><td>${term}</td><td>${code}</td><td>${name}</td>
      <td>${credits}</td><td>${grade}</td><td></td><td></td><td>${remote}</td></tr>`).join("");
  return schoolWithTranscript(courseHeaderOnly.replace("</table>", `${rows}</table>`));
}

function schoolWithCourseRows(courses: { term: string; grade: string }[]) {
  return schoolWithTranscriptRows(courses.map(({ term, grade }, index) => ({
    index: String(index + 1),
    term,
    code: `CS1000${index}`,
    name: `Course ${index + 1}`,
    credits: "3",
    grade,
    remote: "否",
  })));
}

function schoolWithGradeRows(grades: string[]): ReturnType<typeof fakeSchoolLogin> {
  return schoolWithCourseRows(grades.map((grade) => ({ term: "1142", grade })));
}

test("fresh saved scores after relaunch need no query or status control", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = schoolWithGradeRows(["A+"]);
  let queries = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") queries++;
    return school(request, response);
  };
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const main = await openScores(page);
    await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
  }, testInfo, options);
  expect(queries).toBe(1);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const main = await visitScores(page);
    await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
    await expect(main.getByRole("button", { name: "重新整理", exact: true })).toBeEnabled();
    await expect(main.getByRole("button", { name: "同步狀態", exact: true })).toHaveCount(0);
    await expect(main.getByRole("status", { name: "同步狀態", exact: true })).toHaveCount(0);
    expect(queries).toBe(1);
  }, testInfo, options);
});

test("score refresh retries connectivity, hurries, and classifies a 503 body without retrying it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const original = schoolWithGradeRows(["A+"]);
  const updated = schoolWithGradeRows(["B+"]);
  let mode: "original" | "updated" | "disconnect" | "http" = "original";
  let reads = 0;
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url?.startsWith("/account/login")) posts += 1;
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
      reads += 1;
      if (mode === "disconnect") return void response.destroy();
      if (mode === "http") return response.writeHead(503).end("Unavailable");
    }
    return (mode === "original" ? original : updated)(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const main = await openScores(page);
    const refresh = main.getByRole("button", { name: "重新整理", exact: true });
    const progress = main.getByRole("status", { name: "同步狀態", exact: true });
    const failure = main.getByRole("button", { name: "同步狀態", exact: true });
    const cached = main.getByRole("cell", { name: "A+", exact: true });
    const replacement = main.getByRole("cell", { name: "B+", exact: true });
    await expect(cached).toBeVisible();
    await expect(refresh).toBeEnabled();
    expect(reads).toBe(1);
    const initialPosts = posts;
    mode = "disconnect";
    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    await expect(cached).toBeVisible();
    await expect(main.getByRole("alert")).toHaveCount(0);
    mode = "updated";
    await refresh.click();
    await expect(replacement).toBeVisible();
    expect(reads).toBe(3);

    mode = "http";
    await refresh.click();
    await expect(main.getByRole("alert")).toBeVisible();
    await expect(replacement).toBeVisible();
    await advanceMainClock(desktop, 9000);
    expect(reads).toBe(4);
    expect(posts).toBe(initialPosts);

    mode = "disconnect";
    await refresh.click();
    for (const [attempt, delay] of [1000, 3000, 5000].entries()) {
      await expect.poll(() => reads).toBe(5 + attempt);
      await expect.poll(() => mainClockWaits(desktop)).toContain(delay);
      await expect(replacement).toBeVisible();
      await expect(progress).toHaveAccessibleDescription("同步中…");
      await expect(failure).toHaveCount(0);
      await expect(main.getByRole("alert")).toHaveCount(0);
      await advanceMainClock(desktop, delay);
    }
    await expect(main.getByRole("alert")).toHaveText("無法連線，請檢查網路連線");
    await expect(failure).toHaveAccessibleDescription("失敗");
    await expect(replacement).toBeVisible();
    expect(reads).toBe(8);
    expect(posts).toBe(initialPosts);

    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await signOutInSettings(desktop, page);
    await expect(replacement).toHaveCount(0);
    await advanceMainClock(desktop, 9000);
    expect(reads).toBe(9);
    expect(posts).toBe(initialPosts);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

test("shows saved scores after relaunch while the school sends updated scores", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithCreditRows([["1", "CS101", "1".repeat(620)]]);
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async (desktop) => {
    const main = await openScores(await desktop.firstWindow());
    await expect(main.getByRole("cell", { name: "∞", exact: true })).toBeVisible();
  }, testInfo, options);

  const updated = schoolWithGradeRows(["B+"]);
  const release = Promise.withResolvers<void>();
  let requested = false;
  schoolHandler.respond = async (request, response) => {
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
      requested = true;
      await release.promise;
    }
    updated(request, response);
  };

  try {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      const later = Date.now() + 7 * 24 * 60 * 60 * 1000;
      await setMainClock(desktop, later);
      await page.clock.setFixedTime(later);
      const main = await visitScores(page);
      const header = main.getByRole("heading", { level: 1 }).locator("..");
      try {
        await expect.poll(() => requested).toBe(true);
        await expect(main.getByRole("cell", { name: "∞", exact: true })).toBeVisible();
        await expect(main.getByRole("progressbar")).toHaveCount(0);
        await expect(header.getByText("已快取於 上週", { exact: true })).toBeVisible();
        await page.clock.setFixedTime(Date.now());
      } finally {
        release.resolve();
      }
      await expect(main.getByRole("cell", { name: "B+", exact: true })).toBeVisible();
      await expect(main.getByRole("cell", { name: "∞", exact: true })).toHaveCount(0);
      await expect(header.getByText("已快取於 現在", { exact: true })).toBeVisible();
    }, testInfo, options);
  } finally {
    release.resolve();
  }
});

test("keeps saved scores and their update time when the school is offline or returns an error", async ({
  page, desktop, backendHandler, schoolHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const valid = schoolWithGradeRows(["A+"]);
  schoolHandler.respond = valid;
  const main = await openScores(page);
  const grade = main.getByRole("cell", { name: "A+", exact: true });
  await expect(grade).toBeVisible();
  const later = Date.now() + 2 * 24 * 60 * 60 * 1000;
  await setMainClock(desktop, later);
  await page.clock.setFixedTime(later);
  const timestamp = main.getByText("已快取於 前天", { exact: true });

  schoolHandler.respond = (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return valid(request, response);
    response.destroy();
  };
  await reopenScores(main);
  await expect(main.getByRole("alert")).toHaveText("無法連線，請檢查網路連線", { timeout: 12_000 });
  await expect(grade).toBeVisible();
  await expect(timestamp).toBeVisible();
  const dot = page.getByRole("button", { name: "同步狀態", exact: true });
  const details = page.getByRole("group", { name: "同步狀態" });
  await expect(dot).toHaveAccessibleDescription("失敗");
  await dot.click();
  await expect(details.getByRole("definition")).toHaveText(["失敗", "2 天前"]);
  await expect(details.getByText("無法連線，請檢查網路連線", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return valid(request, response);
    response.writeHead(503).end();
  };
  await reopenScores(main);
  await expect(main.getByRole("alert")).toHaveText("無法解析成績資料。");
  await expect(grade).toBeVisible();
  await expect(timestamp).toBeVisible();
  await expect(dot).toHaveAccessibleDescription("失敗");
  await dot.click();
  await expect(details.getByText("無法解析成績資料。", { exact: true })).toBeVisible();
  await expect(details.getByText("無法連線，請檢查網路連線", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("navigation").getByRole("button", { name: "課表", exact: true }).click();
  await dot.click();
  const scoreRow = details.getByText("成績系統", { exact: true }).locator("..");
  await expect(scoreRow.getByRole("definition")).toHaveText("失敗");
  await expect(details.getByText("無法解析成績資料。", { exact: true })).toBeVisible();
});

test("scores wait for network recovery with fresh saved scores and report offline after exhaustion", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  let school = schoolWithGradeRows(["A+"]);
  let scoreRequests = 0;
  schoolHandler.respond = (request, response) => {
    if (request.headers["x-tigerduck-test-school-origin"] === scoreOrigin) scoreRequests += 1;
    return school(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const main = await openScores(page);
    const grade = (name: string) => main.getByRole("cell", { name, exact: true });
    const refresh = main.getByRole("button", { name: "重新整理", exact: true });
    const progress = main.getByRole("status", { name: "同步狀態", exact: true });
    const failure = main.getByRole("button", { name: "同步狀態", exact: true });
    const alert = main.getByRole("alert");
    const setOnline = (online: boolean) => desktop.evaluate(({ net }, value) => {
      net.isOnline = () => value;
    }, online);
    await expect(grade("A+")).toBeVisible();
    expect(scoreRequests).toBe(1);

    await setOnline(false);
    await reopenScores(main);
    await expect(progress).toHaveAccessibleDescription("同步中…");
    await expect(grade("A+")).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(refresh).toBeEnabled();
    expect(scoreRequests).toBe(1);

    school = schoolWithGradeRows(["B+"]);
    await setOnline(true);
    await advanceMainClock(desktop, 1000);
    await expect(grade("B+")).toBeVisible();
    await expect(progress).toHaveCount(0);
    await expect(failure).toHaveCount(0);
    expect(scoreRequests).toBe(2);

    await setOnline(false);
    await refresh.click();
    for (const wait of [1000, 3000, 5000]) {
      await expect.poll(() => mainClockWaits(desktop)).toContain(wait);
      await expect(progress).toHaveAccessibleDescription("同步中…");
      await expect(grade("B+")).toBeVisible();
      await expect(alert).toHaveCount(0);
      await expect(failure).toHaveCount(0);
      expect(scoreRequests).toBe(2);
      await advanceMainClock(desktop, wait);
    }
    await expect(alert).toHaveText("無法連線，請檢查網路連線");
    await expect(failure).toHaveAccessibleDescription("失敗");
    await expect(grade("B+")).toBeVisible();
    expect(scoreRequests).toBe(2);

    await refresh.click();
    await expect(progress).toHaveAccessibleDescription("同步中…");
    await expect(refresh).toBeEnabled();
    school = schoolWithGradeRows(["C+"]);
    await setOnline(true);
    await refresh.click();
    await expect(grade("C+")).toBeVisible();
    await expect(alert).toHaveCount(0);
    expect(scoreRequests).toBe(3);

    await setOnline(false);
    await refresh.click();
    await expect(progress).toHaveAccessibleDescription("同步中…");
    await expect(refresh).toBeEnabled();
    await signOutInSettings(desktop, page);
    await expect(grade("C+")).toHaveCount(0);
    await setOnline(true);
    await advanceMainClock(desktop, 9000);
    expect(scoreRequests).toBe(3);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.now() });
});


test("ignores the score snapshot of another student on the same computer", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["A+"]);
  await withDesktop(async (desktop) => {
    const main = await openScores(await desktop.firstWindow());
    await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
  }, testInfo, desktopOptions);

  const relativePath = "feature-cache/personal/scores/history.json";
  const original = await readFile(desktopProfilePath(testInfo, relativePath));
  const profileName = "other-user";
  const studentId = "OTHER-STUDENT";
  const school = fakeSchoolLogin({ studentIds: [fakeStudentId, studentId] });
  schoolHandler.respond = (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
    response.writeHead(503).end();
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
    // Simulate a leftover snapshot with the original student's data and ownership intact.
    const leftover = join(dirname(desktopProfilePath(testInfo)), profileName, relativePath);
    await mkdir(dirname(leftover), { recursive: true });
    await writeFile(leftover, original);
    const main = await visitScores(page);
    await expect(main.getByRole("alert")).toHaveText("無法解析成績資料。");
    await expect(main.getByRole("table")).toHaveCount(0);
    await expect(main.getByText(/^已快取於 /)).toHaveCount(0);
  }, testInfo, { ...desktopOptions, profileName });
});

test("score history requires school sign-in and opens the transcript after signing in", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = schoolWithGradeRows(["A+"]);
  let schoolRequests = 0;
  schoolHandler.respond = (request, response) => {
    schoolRequests += 1;
    return school(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page);
    const main = await visitScores(page);

    await expect(main.getByRole("heading", { name: "尚未登入", exact: true })).toBeVisible();
    await expect(main.getByText("尚未登入，無法查看歷年成績", { exact: true })).toBeVisible();
    await expect(main.getByRole("table")).toHaveCount(0);
    await main.getByRole("button", { name: "登入", exact: true }).click();
    await expect(await loginScreen(page)).toBeVisible();
    expect(schoolRequests).toBe(0);

    await expect(await signInToSchool(page)).toHaveCount(0);
    const semester = main.getByRole("table", { name: "114 學年度 · 第 2 學期" });
    await expect(semester.getByRole("row", { name: /Course 1.*A\+/ })).toBeVisible();
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

const scoreOrigin = "https://stuinfosys.ntust.edu.tw";
const ssoOrigin = "https://ssoam2.ntust.edu.tw";
const scoreLogin = "/account/login?service=score";

test("signing out deletes the saved score history", async ({ page, desktop, backendHandler, schoolHandler }, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["A+"]);
  const main = await openScores(page);
  await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
  const snapshot = desktopProfilePath(testInfo, "feature-cache", "personal", "scores", "history.json");
  expect((await stat(snapshot)).isFile()).toBe(true);

  await signOutInSettings(desktop, page);
  await expect(await loginScreen(page)).toBeVisible();
  await expect(stat(snapshot)).rejects.toMatchObject({ code: "ENOENT" });
});

test("changing student deletes the saved score history and hides the previous scores", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["A+"]);
  const studentId = "OTHER-STUDENT";
  const school = fakeSchoolLogin({ studentIds: [fakeStudentId, studentId] });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const main = await openScores(page);
    const previousGrade = main.getByRole("cell", { name: "A+", exact: true });
    await expect(previousGrade).toBeVisible();
    const snapshot = desktopProfilePath(testInfo, "feature-cache", "personal", "scores", "history.json");
    expect((await stat(snapshot)).isFile()).toBe(true);

    schoolHandler.respond = (request, response) => {
      if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll" && request.url !== "/StuScoreQueryServ/") return school(request, response);
      response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
    };
    await main.getByRole("button", { name: "重新整理", exact: true }).click();
    const signInAgain = main.getByRole("alert").getByRole("button", { name: "重新登入", exact: true });
    await expect(signInAgain).toBeVisible();
    await expect(previousGrade).toBeVisible();
    await signInAgain.click();

    // Keep the next transcript unavailable so a fresh response cannot overwrite a leftover snapshot.
    schoolHandler.respond = (request, response) => {
      if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
      response.writeHead(503).end();
    };
    await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
    await expect(main.getByRole("alert")).toHaveText("無法解析成績資料。");
    await expect(main.getByRole("table")).toHaveCount(0);
    await expect(stat(snapshot)).rejects.toMatchObject({ code: "ENOENT" });
  }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
});

test("asks for school sign-in again and keeps cached scores when the password cannot be saved", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["A+"]);

  await withDesktop(async (desktop) => {
    await desktop.evaluate(({ shell }) => {
      shell.openExternal = async () => { throw new Error("School sign-in should stay in the app"); };
    });
    const page = await desktop.firstWindow();
    const main = await openScores(page);
    await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();

    const updated = schoolWithGradeRows(["B+"]);
    const scoreRoot = "/StuScoreQueryServ/";
    const callback = scoreRoot + "SamlCallback";
    let ssoExpired = true;
    schoolHandler.respond = async (request, response) => {
      const origin = request.headers["x-tigerduck-test-school-origin"];
      const cookies = (request.headers.cookie ?? "").split("; ");
      if (origin === scoreOrigin && request.url === scoreRoot + "StuScoreQuery/DisplayAll") {
        if (cookies.includes("score-session=fresh")) return updated(request, response);
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === scoreOrigin && request.url === scoreRoot) {
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === ssoOrigin && request.url === scoreLogin && !ssoExpired && cookies.includes("sso-session=yes")) {
        return response.end(`<form method="post" action="${scoreOrigin + callback}">
          <input name="SAMLResponse" value="score-assertion">
        </form>`);
      }
      if (origin === scoreOrigin && request.url === callback && request.method === "POST") {
        const fields = new URLSearchParams(await text(request));
        if (fields.get("SAMLResponse") !== "score-assertion") return response.writeHead(400).end();
        return response.writeHead(200, { "Set-Cookie": "score-session=fresh; Path=/; Secure; HttpOnly" }).end();
      }
      if (request.url === "/course-callback") {
        response.once("finish", () => {
          if (response.statusCode === 302) ssoExpired = false;
        });
      }
      return updated(request, response);
    };
    await main.getByRole("button", { name: "重新整理", exact: true }).click();

    const prompt = main.getByRole("alert").filter({ hasText: "登入階段已過期" });
    const signInAgain = prompt.getByRole("button", { name: "重新登入", exact: true });
    await expect(signInAgain).toBeVisible();
    await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();

    await signInAgain.click();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect(main.getByRole("cell", { name: "B+", exact: true })).toBeVisible();
    await expect(main.getByRole("cell", { name: "A+", exact: true })).toHaveCount(0);
    await expect(prompt).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
});

for (const { name, location, keepsExpiring, status = 200 } of [
  { name: "an inline SSO form with mixed-case fields silently renews the score session" },
  { name: "an SSO redirect silently renews the score session", location: ssoOrigin + scoreLogin },
  { name: "a redirect to another host silently renews the score session", location: "https://ssoam.ntust.edu.tw/" },
  { name: "a second expired response shows Mac's session expired error", location: ssoOrigin + scoreLogin, keepsExpiring: true },
  // Mac ignores the status of the score page and checks its body for an SSO form.
  { name: "an SSO form with an error status silently renews the score session", status: 401 },
  { name: "a second SSO form with an error status shows Mac's session expired error", status: 503, keepsExpiring: true },
]) {
  test(name, async ({ desktopOptions, backendHandler, schoolHandler }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const scores = schoolWithGradeRows(["A+"]);
    const scoreRoot = "/StuScoreQueryServ/";
    const callback = scoreRoot + "SamlCallback";
    let reads = 0;
    let logins = 0;
    let bouncing = keepsExpiring;
    schoolHandler.respond = async (request, response) => {
      const origin = request.headers["x-tigerduck-test-school-origin"];
      const cookies = (request.headers.cookie ?? "").split("; ");
      if (origin === scoreOrigin && request.url === scoreRoot + "StuScoreQuery/DisplayAll") {
        reads += 1;
        if (!bouncing && cookies.includes("score-session=fresh")) return scores(request, response);
        response.setHeader("Set-Cookie", "score-session=expired; Path=/; Secure; HttpOnly");
        if (location) return response.writeHead(302, { location }).end();
        return response.writeHead(status, { "Content-Type": "text/html" })
          .end('<form action="/account/login"><input name="username"><input name="PASSWORD" type="password"></form>');
      }
      if (origin === scoreOrigin && request.url === scoreRoot) {
        // The score server cannot start a new SSO flow while its expired cookie is present.
        if (cookies.includes("score-session=expired")) return response.writeHead(409).end();
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === ssoOrigin && request.url === scoreLogin) {
        if (request.method === "GET") {
          return response.end(`<form id="loginForm" action="${scoreLogin}">
            <input name="__RequestVerificationToken" value="score-token">
            <input name="Username"><input name="Password" type="password">
          </form>`);
        }
        logins += 1;
        const fields = new URLSearchParams(await text(request));
        if (fields.get("__RequestVerificationToken") !== "score-token" ||
            fields.get("Username") !== fakeStudentId || fields.get("Password") !== fakePassword) {
          return response.writeHead(400).end();
        }
        return response.end(`<form method="post" action="${scoreOrigin + callback}">
          <input name="SAMLResponse" value="score-assertion">
        </form>`);
      }
      if (origin === scoreOrigin && request.url === callback && request.method === "POST") {
        const fields = new URLSearchParams(await text(request));
        if (fields.get("SAMLResponse") !== "score-assertion") return response.writeHead(400).end();
        return response.writeHead(200, { "Set-Cookie": "score-session=fresh; Path=/; Secure; HttpOnly" }).end("Score home");
      }
      return scores(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      const main = await openScores(page);
      const storedFiles = ["school-account.json", "school-credentials.json"]
        .map((filename) => desktopProfilePath(testInfo, filename));
      const readStoredFiles = () => Promise.all(storedFiles.map((path) => readFile(path, "utf8")));
      const saved = await readStoredFiles();
      if (keepsExpiring) {
        // With the saved password, Mac shows only its redirectedToSSO text: there is nothing to sign in with.
        await expect(main.getByRole("alert")).toHaveText("登入階段已過期");
        await expect(main.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
        // Observe the request count beyond the old score page's retry intervals.
        await delay(5200);
      } else {
        await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
        await expect(main.getByRole("alert")).toHaveCount(0);
      }
      expect({ reads, logins }).toEqual({ reads: 2, logins: 1 });
      if (!keepsExpiring) return;

      // Mac shows the same text in the sync status, keeps the account and recovers on the next read.
      await page.getByRole("button", { name: "同步狀態", exact: true }).click();
      await expect(page.getByRole("group", { name: "同步狀態" }).getByText("登入階段已過期", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      expect(await readStoredFiles()).toEqual(saved);
      bouncing = false;
      await reopenScores(main);
      await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
      await expect(main.getByRole("alert")).toHaveCount(0);
      expect(await readStoredFiles()).toEqual(saved);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

for (const { description, failure } of [
  { description: "an unreadable score page", failure: schoolWithTranscript("<html><div>garbled response</div></html>") },
  {
    description: "a blank HTTP 503",
    failure: ((_request, response) => { response.writeHead(503).end(); }) as ReturnType<typeof fakeSchoolLogin>,
  },
]) {
  test(`${description} shows the Mac parse error above the empty state without polling and recovers on reopening`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const valid = schoolWithGradeRows(["FAIL"]);
    let reads = 0;
    schoolHandler.respond = (request, response) => {
      if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return valid(request, response);
      return (++reads === 1 ? failure : valid)(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await page.emulateMedia({ colorScheme: "light" });
      await expect(await signInToSchool(page)).toHaveCount(0);
      const storedFiles = ["school-account.json", "school-credentials.json"]
        .map((filename) => desktopProfilePath(testInfo, filename));
      const readStoredFiles = () => Promise.all(storedFiles.map((path) => readFile(path, "utf8")));
      const saved = await readStoredFiles();

      const main = await visitScores(page);
      const alert = main.getByRole("alert");
      const empty = main.getByRole("heading", { name: "尚無成績資料", exact: true });
      await expect(alert).toHaveText("無法解析成績資料。");
      await expect(empty).toBeVisible();
      await expect(main.getByText("按重新整理 (Ctrl+R) 從台科大成績入口抓取成績單。", { exact: true })).toBeVisible();
      await expect(main.getByRole("table")).toHaveCount(0);
      const [alertBox, emptyBox] = await Promise.all([alert.boundingBox(), empty.boundingBox()]);
      expect(alertBox!.y + alertBox!.height).toBeLessThanOrEqual(emptyBox!.y);
      // Mac shows a filled red warning triangle beside the message in the normal text color.
      const triangle = alert.locator("svg path");
      await expect(triangle).toHaveCSS("fill", lightSystemRed);
      await expect(triangle).toHaveCSS("stroke", "none");
      // The exclamation mark is cut out of the filled triangle.
      await expect(triangle).toHaveCSS("fill-rule", "evenodd");
      const textColor = await page.locator("body").evaluate((body) => getComputedStyle(body).color);
      await expect(alert).toHaveCSS("color", textColor);
      await expect(alert).toHaveCSS("border-radius", "12px");
      const hintSize = await main.locator(".empty-state p").evaluate((hint) => getComputedStyle(hint).fontSize);
      await expect(alert).toHaveCSS("font-size", hintSize);
      expect(await readStoredFiles()).toEqual(saved);
      // Observe the school server past the old first two retry intervals.
      await delay(5200);
      expect(reads).toBe(1);

      await reopenScores(main);
      await expect(main.getByRole("cell", { name: "FAIL", exact: true })).toBeVisible();
      await expect(alert).toHaveCount(0);
      expect(await readStoredFiles()).toEqual(saved);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

test("a score page with an error status still shows and saves the transcript it carries", async ({
  page, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchoolLogin();
  let reads = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
    if (++reads > 1) return response.destroy();
    const row = `<tr><td>1</td><td>1142</td><td>CS10001</td><td>Course 1</td>
      <td>3</td><td>A-</td><td></td><td></td><td>否</td></tr>`;
    response.writeHead(503, { "content-type": "text/html; charset=utf-8" })
      .end(courseHeaderOnly.replace("</table>", `${row}</table>`));
  };

  const main = await openScores(page);
  const grade = main.getByRole("cell", { name: "A-", exact: true });
  await expect(grade).toBeVisible();
  await expect(main.getByRole("alert")).toHaveCount(0);
  const snapshot = desktopProfilePath(testInfo, "feature-cache", "personal", "scores", "history.json");
  expect((await stat(snapshot)).isFile()).toBe(true);

  // Like Mac, the transcript is saved, so reopening shows it from the fresh snapshot without asking the school.
  await reopenScores(main);
  await expect(grade).toBeVisible();
  await expect(main.getByText("已快取於 現在", { exact: true })).toBeVisible();
  await expect(main.getByRole("alert")).toHaveCount(0);
  await delay(750);
  expect(reads).toBe(1);
});

const scoreSignInForm = `<form id="loginForm" action="${scoreLogin}">
  <input name="__RequestVerificationToken" value="score-token">
  <input name="Username"><input name="Password" type="password">
</form>`;

// Mac's messages for a failed score sign-in, from SSOLoginService.swift and NTUSTScoreService.swift.
const scoreCallback = "/StuScoreQueryServ/SamlCallback";
const netIqOrigin = "https://ssoam.ntust.edu.tw";
const netIqLogin = `${netIqOrigin}/nidp/idff/sso?id=ntust`;

for (const target of ["https://ntust.edu.tw.example.com/score", "http://stuinfosys.ntust.edu.tw/score"]) {
  test(`the score sign-in never requests ${new URL(target).origin}, outside the pinned school hosts`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const valid = schoolWithGradeRows(["A+"]);
    let failing = false;
    let outside = 0;
    schoolHandler.respond = (request, response) => {
      const origin = request.headers["x-tigerduck-test-school-origin"];
      if (origin === new URL(target).origin) outside += 1;
      if (failing && origin === scoreOrigin && request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
        return response.writeHead(302, { location: target }).end();
      }
      return valid(request, response);
    };

    await expect(await signInToSchool(page)).toHaveCount(0);
    failing = true;
    const main = await visitScores(page);
    await expect(main.getByRole("alert")).toBeVisible();
    expect(outside).toBe(0);
  });
}

// Sign-ins Mac completes: it posts a form without an antiforgery token and follows a bridge
// through any https host under ntust.edu.tw (SSOLoginService.swift, CredentialPost.isSchoolTarget).
for (const { name, signInForm, bridgeHost } of [
  {
    name: "a score sign-in form without an antiforgery token",
    signInForm: scoreSignInForm.replace('<input name="__RequestVerificationToken" value="score-token">', ""),
  },
  { name: "a score sign-in bridge through another school host", bridgeHost: "https://relay.ntust.edu.tw" },
]) {
  test(`${name} signs in like Mac and shows the transcript`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const valid = schoolWithGradeRows(["A+"]);
    let failing = false;
    let posts = 0;
    const html = (response: ServerResponse, body: string) =>
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    const toScore = `<form method="post" action="${scoreOrigin + scoreCallback}"><input name="SAMLResponse" value="score"></form>`;
    schoolHandler.respond = async (request, response) => {
      const origin = request.headers["x-tigerduck-test-school-origin"];
      const cookies = (request.headers.cookie ?? "").split("; ");
      if (!failing) return valid(request, response);
      if (origin === scoreOrigin && request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
        if (cookies.includes("score-session=fresh")) return valid(request, response);
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === scoreOrigin && request.url === "/StuScoreQueryServ/") {
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === ssoOrigin && request.url === scoreLogin) {
        if (request.method === "GET") return html(response, signInForm ?? scoreSignInForm);
        posts += 1;
        const fields = new URLSearchParams(await text(request));
        if (fields.get("Username") !== fakeStudentId || fields.get("Password") !== fakePassword) {
          return response.writeHead(400).end();
        }
        if (!bridgeHost) return html(response, toScore);
        return html(response, `<form method="post" action="${bridgeHost}/saml"><input name="SAMLResponse" value="relay"></form>`);
      }
      if (bridgeHost && origin === bridgeHost && request.url === "/saml" && request.method === "POST") {
        request.resume();
        return html(response, toScore);
      }
      if (origin === scoreOrigin && request.url === scoreCallback && request.method === "POST") {
        request.resume();
        return response.writeHead(200, { "Set-Cookie": "score-session=fresh; Path=/; Secure; HttpOnly" }).end("Score home");
      }
      return valid(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      failing = true;
      const main = await visitScores(page);
      await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
      await expect(main.getByRole("alert")).toHaveCount(0);
      expect(posts).toBe(1);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

for (const { failure, message, ssoSessionLost, entry, signInForm = scoreSignInForm, signIn, scorePage } of [
  {
    failure: "an error status on the score service entry page while the SSO session lasts",
    // Mac reads the blank page whatever its status, finds SSO signed in and is bounced again.
    message: "登入階段已過期",
    entry: (response: ServerResponse) => response.writeHead(503).end(),
  },
  {
    failure: "an error status on the score service entry page after the SSO session ended",
    message: "找不到 SSO 登入表單。",
    ssoSessionLost: true,
    entry: (response: ServerResponse) => response.writeHead(503).end(),
  },
  {
    failure: "a rejected password with the school's reason",
    message: "登入失敗：帳號或密碼錯誤",
    signIn: (response: ServerResponse) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(`<div class="validation-summary-errors"><ul>\n  <li>帳號或密碼錯誤</li>\n</ul></div>${scoreSignInForm}`),
  },
  {
    failure: "a rejected password without a reason",
    message: "登入失敗，請確認您的帳號與密碼。",
    signIn: (response: ServerResponse) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(scoreSignInForm),
  },
  {
    failure: "a sign-in step that leaves the school",
    message: "伺服器回應無效",
    signIn: (response: ServerResponse) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end('<form method="post" action="https://example.com/callback"><input name="SAMLResponse" value="a"></form>'),
  },
  {
    failure: "a sign-in sent to the NetIQ form of the other SSO host",
    message: "找不到 SSO 登入表單。",
    entry: (response: ServerResponse) => response.writeHead(302, { location: netIqLogin }).end(),
  },
  {
    failure: "a password post redirected off https",
    message: "伺服器回應無效",
    signIn: (response: ServerResponse) => response.writeHead(302, { location: "http://ssoam2.ntust.edu.tw/account/done" }).end(),
  },
  {
    failure: "a password post answered with a 307 redirect",
    message: "伺服器回應無效",
    signIn: (response: ServerResponse) => response.writeHead(307, { location: ssoOrigin + scoreLogin }).end(),
  },
  {
    failure: "a sign-in form that posts the password off the SSO host",
    message: "伺服器回應無效",
    signInForm: scoreSignInForm.replace(`action="${scoreLogin}"`, 'action="https://example.com/account/login"'),
  },
  {
    failure: "an accepted password that leaves no SSO session",
    message: "伺服器回應無效",
    ssoSessionLost: true,
    signIn: (response: ServerResponse) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(`<form method="post" action="${scoreOrigin + scoreCallback}"><input name="SAMLResponse" value="a"></form>`),
  },
  {
    failure: "a score page in no known text encoding",
    message: "伺服器回應無效",
    scorePage: (response: ServerResponse) => response.writeHead(200, { "content-type": "text/html" })
      .end(Buffer.from([0xff, 0xff])),
  },
]) {
  test(`${failure} shows Mac's message, keeps the saved account and recovers on reopening`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const valid = schoolWithGradeRows(["A+"]);
    let failing = false;
    let recovered = false;
    schoolHandler.respond = (request, response) => {
      const origin = request.headers["x-tigerduck-test-school-origin"];
      if (!failing || (recovered && request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll")) {
        return valid(request, response);
      }
      if (origin === scoreOrigin && request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
        if (scorePage) return scorePage(response);
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === scoreOrigin && request.url === "/StuScoreQueryServ/") {
        if (entry) return entry(response);
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      if (origin === ssoOrigin && request.url === scoreLogin) {
        if (request.method === "GET") {
          return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(signInForm);
        }
        request.resume();
        if (signIn) return signIn(response);
      }
      if (origin === netIqOrigin) {
        return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<form id="IDPLogin" method="post">
          <input name="Ecom_User_ID"><input name="Ecom_Password" type="password">
        </form>`);
      }
      if (origin === scoreOrigin && request.url === scoreCallback && request.method === "POST") {
        request.resume();
        return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("Score home");
      }
      if (origin === ssoOrigin && request.url === "/" && ssoSessionLost) {
        return response.writeHead(302, { location: ssoOrigin + scoreLogin }).end();
      }
      return valid(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      const storedFiles = ["school-account.json", "school-credentials.json"]
        .map((filename) => desktopProfilePath(testInfo, filename));
      const readStoredFiles = () => Promise.all(storedFiles.map((path) => readFile(path, "utf8")));
      const saved = await readStoredFiles();

      failing = true;
      const main = await visitScores(page);
      await expect(main.getByRole("alert")).toContainText(message);
      // The saved password is there, so Mac offers no sign-in button.
      await expect(main.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
      await expect(main.getByRole("table")).toHaveCount(0);
      await page.getByRole("button", { name: "同步狀態", exact: true }).click();
      const details = page.getByRole("group", { name: "同步狀態" });
      await expect(details.getByText(message, { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      expect(await readStoredFiles()).toEqual(saved);

      recovered = true;
      await reopenScores(main);
      await expect(main.getByRole("cell", { name: "A+", exact: true })).toBeVisible();
      await expect(main.getByRole("alert")).toHaveCount(0);
      expect(await readStoredFiles()).toEqual(saved);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

test("reopening scores retries a failed request after showing the empty state", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const valid = schoolWithGradeRows(["FAIL"]);
  let reads = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return valid(request, response);
    if (++reads === 1) return response.writeHead(503).end();
    return valid(request, response);
  };

  const main = await openScores(page);
  const alert = main.getByRole("alert");
  await expect(alert).toHaveText("無法解析成績資料。");
  await expect(main.getByRole("button", { name: "重新整理", exact: true })).toBeEnabled();
  await expect(main.getByRole("heading", { name: "尚無成績資料", exact: true })).toBeVisible();
  await expect(main.getByText("按重新整理 (Ctrl+R) 從台科大成績入口抓取成績單。", { exact: true })).toBeVisible();
  await delay(500);
  expect(reads).toBe(1);

  await reopenScores(main);
  await expect(main.getByRole("cell", { name: "FAIL", exact: true })).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(reads).toBe(2);
});

function schoolWithCreditRows(courses: [index: string, code: string, credits: string][]) {
  return schoolWithTranscriptRows(courses.map(([index, code, credits]) => ({
    index,
    term: "1142",
    code,
    name: "Course",
    credits,
    grade: "A",
    remote: "No",
  })));
}

test("uses Mac credit values and sorts by the padded course index", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithCreditRows([
    [" 2 ", "CS102", " 3 "],
    ["1", "CS101", " [ 2.5 ] "],
    ["3", "CS103", "1".repeat(620)],
  ]);
  const main = await openScores(page);
  const table = main.getByRole("table");
  await expect.soft(table.locator("tbody code")).toHaveText(["CS101", "CS102", "CS103"]);
  for (const [code, credits] of [["CS101", "2.5"], ["CS102", "3"], ["CS103", "∞"]]) {
    await expect.soft(table.getByRole("row", { name: new RegExp(code) }).getByRole("cell").nth(1))
      .toHaveText(credits);
  }
});

test("formats fractional course credits with Mac tie rounding", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithCreditRows(
    ["1.125", "1.375", "1.145", "2.675", "1.005"].map((credits, index) => [
      String(index + 1), `CS10${index}`, credits,
    ]),
  );

  const main = await openScores(page);
  await expect(main.getByRole("table").locator("tbody td:nth-child(2)"))
    .toHaveText(["1.12", "1.38", "1.14", "2.68", "1"]);
});

for (const { colorScheme, red } of [
  { colorScheme: "light", red: lightSystemRed },
  { colorScheme: "dark", red: "rgb(255, 66, 69)" },
] as const) {
  test(`shows failed score grades in Mac system red in ${colorScheme} appearance`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const failedGrades = ["不通過", "未通過", " fAiL ", "Failed"];
    const otherGrades = ["通過", "A", "F", ""];
    schoolHandler.respond = schoolWithGradeRows([...failedGrades, ...otherGrades]);

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await page.emulateMedia({ colorScheme });
      const table = await test.step("Sign in and load the semester score table", async () => {
        const main = await openScores(page);
        const semester = main.getByRole("table", { name: "114 學年度 · 第 2 學期" });
        await expect(semester.getByRole("row")).toHaveCount(9);
        return semester;
      });
      const gradeCell = (grade: string) => table.getByRole("cell", { name: grade, exact: true });
      await test.step("Passing grades, F, and the missing grade use the normal text color", async () => {
        const normalColor = await table.getByRole("cell", { name: "Course 1", exact: false })
          .evaluate((cell) => getComputedStyle(cell).color);
        for (const grade of otherGrades) {
          await expect(gradeCell(grade || "—")).toHaveCSS("color", normalColor);
        }
      });
      await test.step("Mac failure markers use red text", async () => {
        for (const grade of failedGrades) {
          const cell = gradeCell(grade.trim());
          await expect(cell).toBeVisible();
          await expect.soft(cell, `red for ${grade.trim()} in ${colorScheme} appearance`).toHaveCSS("color", red);
        }
      });
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

for (const restart of [false, true]) {
  test(`opening scores at 23 hours uses the saved results ${restart ? "after restart" : "in the same session"}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const school = schoolWithGradeRows(["A+"]);
    let scoreRequests = 0;
    schoolHandler.respond = (request, response) => {
      if (request.headers["x-tigerduck-test-school-origin"] === scoreOrigin) scoreRequests += 1;
      return school(request, response);
    };

    const options = { ...desktopOptions, testKeystore: "available" as const };
    const grade = (main: Locator) => main.getByRole("cell", { name: "A+", exact: true });
    let initialRequests = 0;
    let reopenedAt = 0;
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      const main = await openScores(page);
      await expect(grade(main)).toBeVisible();
      initialRequests = scoreRequests;
      expect(initialRequests).toBeGreaterThan(0);
      reopenedAt = Date.now() + 23 * 60 * 60 * 1000;
      if (!restart) {
        await setMainClock(desktop, reopenedAt);
        await reopenScores(main);
        await expect(grade(main)).toBeVisible();
        // Let any background request reach the fake school before checking its count.
        await delay(750);
        expect(scoreRequests).toBe(initialRequests);
      }
    }, testInfo, options);

    if (restart) {
      await withDesktop(async (desktop) => {
        const page = await desktop.firstWindow();
        await setMainClock(desktop, reopenedAt);
        const main = await visitScores(page);
        await expect(grade(main)).toBeVisible();
        await delay(750);
        expect(scoreRequests).toBe(initialRequests);
      }, testInfo, options);
    }
  });
}
