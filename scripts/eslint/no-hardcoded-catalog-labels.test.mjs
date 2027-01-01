import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { ESLint } from "eslint";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";
import { translationKeys } from "../../src/shared/localization.mts";

const project = new URL("../../", import.meta.url);
const config = new URL("eslint.config.mjs", project);
const eslint = new ESLint({ cwd: fileURLToPath(project), overrideConfigFile: fileURLToPath(config) });
const ruleId = "renderer/no-hardcoded-catalog-labels";

async function catalogReports(source) {
  const [result] = await eslint.lintText(source, {
    filePath: "src/renderer/features/scores/ScoreHistoryPage.tsx",
  });
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  return result.messages.filter((message) => message.ruleId === ruleId);
}

for (const [label, key] of [
  ["Next month", "a11y_calendar_nav_next"],
  ["Open virtual pass", "library_virtual_pass_action_hint"],
  ["開啟虛擬入館證", "library_virtual_pass_action_hint"],
]) {
  test(`reports the shipped label "${label}" before desktop adopts its key`, async () => {
    assert.ok(!translationKeys.includes(key), `${key} must be absent from the desktop key list`);
    const reports = await catalogReports(`export default <span>${label}</span>;`);
    assert.equal(reports.length, 1);
    assert.ok(reports[0].message.includes(key), reports[0].message);
  });
}

test("reports the historical semester GPA label", async () => {
  const reports = await catalogReports(
    "export default (gpa: number | null) => gpa !== null && <span>GPA {gpa.toFixed(2)}</span>;",
  );
  assert.equal(reports.length, 1);
  assert.ok(reports[0].message.includes("desktop_score_gpa_label"), reports[0].message);
});

test("reports conditional JSX children that can render a literal label", async () => {
  const reports = await catalogReports(
    "export default (ok: boolean) => <>{ok && 'GPA'}{ok ? `GPA` : null}</>;",
  );
  assert.equal(reports.length, 2);
  for (const report of reports) assert.ok(report.message.includes("desktop_score_gpa_label"), report.message);
});

test("reports pending desktop labels", async () => {
  const reports = await catalogReports("export default <span>Show in folder</span>;");
  assert.equal(reports.length, 1);
  assert.ok(reports[0].message.includes("desktop_show_in_folder"), reports[0].message);
});

test("allows localized and dynamic text, symbols, and JSX attributes", async () => {
  const reports = await catalogReports([
    "interface Props { messages: { desktop_score_gpa_label: string }; gpa: number }",
    "export default ({ messages, gpa }: Props) => <span title={'GPA'}>",
    "  {messages.desktop_score_gpa_label}{gpa.toFixed(2)}{`GPA ${gpa}`}{'、'}",
    "</span>;",
  ].join("\n"));
  assert.deepEqual(reports, []);
});

test("ignores JSX children anywhere inside inert templates", async () => {
  const reports = await catalogReports(
    "export default <template>GPA<><span>GPA</span>{'GPA'}</></template>;",
  );
  assert.deepEqual(reports.map(({ message }) => message), []);
});

test("loads the catalog from a different working directory", () => {
  execFileSync(process.execPath, ["--input-type=module", "--eval", "await import(process.argv[1]);", config.href], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
  });
});
