import type { Page } from "@playwright/test";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["zh-TW"] });

const lightFailedGradeColor = "rgb(255, 56, 60)";

const chineseCourseHeader = `<tr><td>#</td><td>學期</td><td>課號</td><td>課名</td><td>學分</td>
  <td>成績</td><td>備註</td><td>向度</td><td>遠距</td></tr>`;

const courseHeaderOnly = `
  <div class="box">
    <div class="box-header"><h2>歷年學業成績列表</h2></div>
    <table>${chineseCourseHeader}</table>
  </div>`;

const rankingBox = `<div class="box">
      <div class="box-header"><h2>排名資料</h2></div>
      <table>
        <tr><td>學期</td><td>班排</td><td>系排</td><td>GPA</td>
          <td>累計班排</td><td>累計系排</td><td>累計 GPA</td></tr>
        <tr><td>1142</td><td>2</td><td>5</td><td>4.12</td><td>3</td><td>7</td><td>3.98</td></tr>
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

for (const { language, more, academic, scores, title } of [
  { language: "zh-TW", more: "更多", academic: "學業", scores: "歷年成績", title: "學業紀錄" },
  { language: "en-US", more: "More", academic: "Academic", scores: "Scores", title: "Academic Record" },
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

for (const { description, body, parseError } of [
  { description: "a header-only course table", body: courseHeaderOnly, parseError: true },
  {
    description: "a ranking-only transcript",
    body: rankingBox,
    parseError: false,
  },
  {
    description: "a help box mentioning rankings outside its header",
    body: rankingBox.replace("<h2>排名資料</h2></div>", "<h2>Help</h2></div><h2>排名資料</h2>"),
    parseError: true,
  },
  {
    description: "a heading with the header class followed by a genuine help header",
    body: rankingBox.replace('<div class="box-header"><h2>排名資料</h2></div>',
      '<h2 class="box-header">排名資料</h2><div class="box-header"><h2>Help</h2></div>'),
    parseError: true,
  },
  {
    description: "a ranking box nested after a help table",
    body: `<div class="box"><div class="box-header"><h2>Help</h2></div>
      <table><tr><td>Help</td></tr></table>${rankingBox}</div>`,
    parseError: false,
  },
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
          <tr><td>學期</td><td>班排</td><td>系排</td><td>GPA</td>
            <td>累計班排</td><td>累計系排</td><td>累計 GPA</td></tr>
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

    await expect(main.getByRole("heading", { level: 2 })).toHaveText([
      "114 學年度 · 第 2 學期", "113 學年度 · 第 1 學期",
    ]);
    await expect(tables.nth(0).getByRole("columnheader")).toHaveText(["課程", "學分", "成績"]);
    await expect(tables.nth(0).getByRole("row", { name: /藝術與人生/ }).getByRole("cell"))
      .toHaveText([/^藝術與人生\nGE3001301[ \n]跨校選修$/, "0.5", "A"], { useInnerText: true });
    await expect(tables.nth(0).getByRole("row", { name: /校定英文能力檢測/ }).getByRole("cell"))
      .toHaveText([/^校定英文能力檢測\nCC1011301$/, "—", "通過"], { useInnerText: true });
    await expect(tables.nth(1).getByRole("row", { name: /演算法/ }).getByRole("cell"))
      .toHaveText([/^演算法\nCS3001301$/, "3", "B+"], { useInnerText: true });
    await expect(loading).toBeHidden();
  } finally {
    releaseTranscript.resolve();
  }
});

function schoolWithTranscript(html: string): ReturnType<typeof fakeSchoolLogin> {
  const school = fakeSchoolLogin();
  return (request, response) => {
    if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  };
}

function schoolWithGradeRows(grades: string[]): ReturnType<typeof fakeSchoolLogin> {
  const rows = grades.map((grade, index) => `
    <tr><td>${index + 1}</td><td>1142</td><td>CS1000${index}</td><td>Course ${index + 1}</td>
      <td>3</td><td>${grade}</td><td></td><td></td><td>否</td></tr>`).join("");
  return schoolWithTranscript(courseHeaderOnly.replace("</table>", `${rows}</table>`));
}

test("an open score page recovers after its incompatible parser asset is replaced", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(["FAIL"]);
  await mkdir(testInfo.outputDir, { recursive: true });
  const asset = testInfo.outputPath("score-grades.wasm.gz");
  // A valid WebAssembly module with no reactor exports.
  await writeFile(asset, gzipSync(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])));
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const storedFiles = ["school-account.json", "school-credentials.json"]
      .map((filename) => desktopProfilePath(testInfo, filename));
    const readStoredFiles = () => Promise.all(storedFiles.map((path) => readFile(path, "utf8")));
    const saved = await readStoredFiles();
    const main = await visitScores(page);
    await expect.soft(main.getByRole("alert")).toHaveText("無法解析成績資料。", { timeout: 1500 });
    expect.soft(await readStoredFiles()).toEqual(saved);

    await copyFile("dist-test/main/score-grades.wasm.gz", asset);

    const nextRead = await page.evaluate(() => window.tigerDuck.getScoreHistory());
    expect.soft(nextRead).toMatchObject({ semesters: [{ courses: [{ grade: "FAIL", passed: false }] }] });
    await expect.soft(main.getByRole("cell", { name: "FAIL", exact: true })).toBeVisible({ timeout: 8000 });
    expect(await readStoredFiles()).toEqual(saved);
  }, testInfo, { ...desktopOptions, scoreParserAsset: asset, testKeystore: "available" });
});

test("score history reads every field of a course with a nested table from SwiftSoup", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(courseHeaderOnly.replace("</table>", `
    <tr><td>1</td><td>1142</td><td>CS100</td>
      <td>Outer<table><tr><td>[2.5]</td><td>FAILED</td><td>Inner note</td></tr></table></td>
      <td>3</td><td>FAIL</td><td>Note</td><td>C</td><td>No</td></tr>
    </table>`));
  const main = await openScores(page);
  await expect(main.getByRole("table").getByRole("cell")).toHaveText([
    /^Outer \[2\.5\] FAILED Inner note\nCS100[ \n]Inner note$/, "2.5", "FAILED",
  ], { useInnerText: true });
});

test("score history keeps a nameless course selected from a nested table", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(courseHeaderOnly.replace("</table>", `
    <tr><td>1</td><td>1142</td><td>CS100</td><td>Outer</td><td>3</td><td>
      <table><tr><td>2</td><td>1142</td><td>CS199</td><td></td>
      <td>3</td><td>FAIL</td><td>Note</td><td>C</td><td>No</td></tr></table>
    </td><td>Note</td><td>C</td><td>No</td></tr>
    </table>`));
  const main = await openScores(page);
  await expect(main.getByRole("row", { name: /CS199 Note/ }).getByRole("cell"))
    .toHaveText(["CS199 Note", "3", "FAIL"]);
});

test("score history ignores repeated Chinese and English column headers", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithTranscript(courseHeaderOnly.replace("<table>", "<table><tbody>").replace("</table>", `
    ${chineseCourseHeader}
    <tr><th>#</th><th>Term</th><th>Course Code</th><th>Course Name</th><th>Credits</th>
      <th>Grade</th><th>Remark</th><th>Dimension</th><th>Distance</th></tr>
    <tr><td>1</td><td>1142</td><td>CS100</td><td>Outer</td>
      <td>3</td><td>A</td><td>Note</td><td>C</td><td>No</td></tr>
    </tbody></table>`));
  const main = await openScores(page);
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["114 學年度 · 第 2 學期"]);
});

for (const { colorScheme, red } of [
  { colorScheme: "light", red: lightFailedGradeColor },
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

test("shows grade text and classifies padded markers using Mac whitespace rules", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const grades = [
    "\u0085fAiL\u0085", "\uFEFFFAIL\uFEFF", "\u0085 \u00A0", "A\u0085\u00A0B",
    "A \u0301B", "\u200BFAILED\u200B", "FA<br>IL",
  ];
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = schoolWithGradeRows(grades);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.emulateMedia({ colorScheme: "light" });
    const main = await openScores(page);
    const table = main.getByRole("table", { name: "114 學年度 · 第 2 學期" });
    const rows = table.getByRole("row");
    await expect(rows).toHaveCount(grades.length + 1);
    const normalColor = await rows.nth(1).getByRole("cell").first().evaluate((cell) => getComputedStyle(cell).color);
    const gradeCell = (index: number) => rows.nth(index + 1).getByRole("cell").last();

    // Read the text exactly. Playwright's string text matchers normalize whitespace.
    for (const [index, label, text] of [
      [0, "U+0085 padding", "fAiL"],
      [1, "U+FEFF padding", "\uFEFFFAIL\uFEFF"],
      [2, "whitespace only", "—"],
      [3, "interior whitespace", "A B"],
      [4, "whitespace grapheme", "A B"],
      [6, "HTML line break", "FA IL"],
    ] as const) {
      expect.soft(await gradeCell(index).textContent(), label).toBe(text);
    }
    await expect.soft(gradeCell(0), "U+0085 padding uses red").toHaveCSS("color", lightFailedGradeColor);
    await expect.soft(gradeCell(1), "U+FEFF padding uses normal text color").toHaveCSS("color", normalColor);
    await expect.soft(gradeCell(5), "U+200B padding uses red").toHaveCSS("color", lightFailedGradeColor);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

for (const { label, markup, text, failed } of [
  { label: "<template>", markup: "<template>FAIL</template>", text: "FAIL", failed: true },
  { label: "<pre> with a newline", markup: "<pre>A \n\u0301B</pre>", text: "A \u0301B" },
  { label: "<pre> with a tab", markup: "<pre>FAIL&#9;&#769;</pre>", text: "FAIL \u0301", failed: false },
  { label: "<pre> with a leading newline", markup: "A<pre>\n\u0301B</pre>", text: "A \u0301B" },
  { label: "<textarea> with a leading newline", markup: "A<textarea>&NewLine;\u0301B</textarea>", text: "A \u0301B" },
  { label: "<noscript>", markup: "<noscript><b>FAIL</b></noscript>", text: "FAIL", failed: true },
  {
    label: "interleaved noscript and textarea",
    markup: "<noscript><textarea>FAIL</noscript></textarea></noscript>",
    text: "FAIL</noscript>",
    failed: false,
  },
  {
    label: "markup inside an SVG title",
    markup: "<svg><title>FA<b>IL</b></title></svg>",
    text: "FA<b>IL</b>",
    failed: false,
  },
  {
    label: "a noscript comment containing an end tag",
    markup: "<noscript><!-- </noscript> -->FAIL</noscript>",
    text: "FAIL",
    failed: true,
  },
  {
    label: "markup inside a MathML title",
    markup: "<math><title>FA<b>IL</b></title></math>",
    text: "FA<b>IL</b>",
    failed: false,
  },
  {
    label: "markup inside an SVG textarea",
    markup: "<svg><textarea>FA<i>IL</i></textarea></svg>",
    text: "FA<i>IL</i>",
    failed: false,
  },
  {
    label: "interleaved noscript and style",
    markup: "<noscript><style>FAIL</noscript>FAILED</style>FAIL</noscript>",
    text: "FAIL",
    failed: true,
  },
]) {
  test(`shows a score grade containing ${label}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    schoolHandler.respond = schoolWithGradeRows([markup]);

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await page.emulateMedia({ colorScheme: "light" });
      const main = await openScores(page);
      const cells = main.getByRole("table", { name: "114 學年度 · 第 2 學期" })
        .getByRole("row", { name: /Course 1/ }).getByRole("cell");
      const grade = cells.last();
      expect.soft(await grade.textContent(), "exact grade text").toBe(text);
      if (failed !== undefined) {
        const color = failed
          ? lightFailedGradeColor
          : await cells.first().evaluate((cell) => getComputedStyle(cell).color);
        await expect.soft(grade, "grade text color").toHaveCSS("color", color);
      }
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

for (const { title, headerCell, indexCell, term, heading } of [
  {
    title: "score history skips a transcript header made of data cells",
    headerCell: "td", indexCell: "td", term: "114H", heading: "114 學年度 · 第 H 學期",
  },
  {
    title: "score history keeps a course whose index is a header cell",
    headerCell: "th", indexCell: "th", term: "1142", heading: "114 學年度 · 第 2 學期",
  },
]) {
  test(title, async ({ page, backendHandler, schoolHandler }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const school = fakeSchoolLogin();
    const header = ["#", "學期", "課號", "課名", "學分", "成績", "備註", "向度", "遠距"]
      .map((label) => `<${headerCell}>${label}</${headerCell}>`).join("");
    schoolHandler.respond = (request, response) => {
      if (request.url !== "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return school(request, response);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`
        <div class="box">
          <div class="box-header"><h2>歷年學業成績列表</h2></div>
          <table>
            <tr>${header}</tr>
            <tr><${indexCell}>1</${indexCell}><td>${term}</td><td>GE3001301</td><td>藝術與人生</td>
              <td>[0.5]</td><td>A</td><td>跨校選修</td><td>C</td><td>否</td></tr>
          </table>
        </div>`);
    };

    const main = await openScores(page);

    await expect(main.getByRole("heading", { level: 2 })).toHaveText([heading]);
    await expect(main.getByRole("table", { name: heading }).getByRole("cell"))
      .toHaveText([/^藝術與人生\nGE3001301[ \n]跨校選修$/, "0.5", "A"], { useInnerText: true });
  });
}
