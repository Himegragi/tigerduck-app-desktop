import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["zh-TW"] });

test("More opens score history and shows the newest semester first once the transcript arrives", async ({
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
              <td>A</td><td></td><td>C</td><td>否</td></tr>
            <tr><td>3</td><td>1142</td><td>CC1011301</td><td>校定英文能力檢測</td><td>&nbsp;</td>
              <td>通過</td><td></td><td></td><td>否</td></tr>
          </tbody>
        </table>
      </div>`);
  };

  const main = page.getByRole("main");
  const loading = main.getByRole("progressbar");
  const tables = main.getByRole("table");
  try {
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "更多", exact: true }).click();
    await main.getByRole("region", { name: "學業" }).getByRole("button", { name: "歷年成績" }).click();
    await expect.poll(() => transcriptRequested).toBe(true);
    await expect(loading).toBeVisible();
    await expect(tables).toHaveCount(0);
    releaseTranscript.resolve();

    await expect(main.getByRole("heading", { level: 2 })).toHaveText([
      "114 學年度 · 第 2 學期", "113 學年度 · 第 1 學期",
    ]);
    await expect(tables.nth(0).getByRole("columnheader")).toHaveText(["課程", "學分", "成績"]);
    await expect(tables.nth(0).getByRole("row", { name: /藝術與人生/ }).getByRole("cell"))
      .toHaveText(["藝術與人生", "0.5", "A"]);
    await expect(tables.nth(0).getByRole("row", { name: /校定英文能力檢測/ }).getByRole("cell"))
      .toHaveText(["校定英文能力檢測", "—", "通過"]);
    await expect(tables.nth(1).getByRole("row", { name: /演算法/ }).getByRole("cell"))
      .toHaveText(["演算法", "3", "B+"]);
    await expect(loading).toBeHidden();
  } finally {
    releaseTranscript.resolve();
  }
});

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

    const main = page.getByRole("main");
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "更多", exact: true }).click();
    await main.getByRole("region", { name: "學業" }).getByRole("button", { name: "歷年成績" }).click();

    await expect(main.getByRole("heading", { level: 2 })).toHaveText([heading]);
    await expect(main.getByRole("table", { name: heading }).getByRole("cell"))
      .toHaveText(["藝術與人生", "0.5", "A"]);
  });
}
