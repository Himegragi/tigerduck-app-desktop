import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { expect, test } from "./fixtures/network";
import { desktopProfilePath } from "./fixtures/electron";
import { timetableShareLink } from "../src/renderer/features/timetable/timetable-share-link";
import { signInToSchool } from "./fixtures/sign-in";
import { decodeTimetableShare } from "../src/shared/timetable-share";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// Unmodified Mac/Android ADR 0023 vectors.
const vectors = readFileSync(join(__dirname, "fixtures/share-codes/ClassTableShareCodeVectors.txt"), "utf8");
for (const match of vectors.matchAll(/^(\w+)\r?\nstudent (\w+), shared ([-\d]+) ([\d:]+) Asia\/Taipei\r?\n((?: {2}[^\r\n]+\r?\n)+)(HTTPS:\/\/[^\s]+)/gm)) {
  const [, name, studentId, day, time, rows, link] = match;
  const terms = rows.trim().split(/\r?\n/).map(row => {
    const [semester, codes] = row.trim().split(": ");
    return { semester, courseNos: codes.split(" ") };
  });
  const sharedAt = new Date(`${day}T${time}:00+08:00`);
  test(`encodes the canonical ADR 0023 link for ${name}`, () => {
    expect(timetableShareLink(studentId, [...terms].reverse(), sharedAt)).toBe(link);
  });
  // The school's roster API only accepts fall, spring and summer semesters.
  if (name === "EXPLICIT_TERMS") continue;
  test(`shares the Mac QR code and corresponding clipboard link for ${name}`, async ({ desktop, page, schoolHandler }, testInfo) => {
    const [{ semester: term, courseNos }, ...history] = terms;
    const [courseNo, ...others] = courseNos;
    schoolHandler.respond = fakeTimetable("Course with multiple meetings", {
      studentIds: [studentId], term, courseNo,
      extraCourses: others.map((courseNo) => ({ courseNo, courseName: courseNo, room: "IB-301", node: "M2" })),
    });
    await page.clock.setFixedTime(sharedAt);
    await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
    if (history.length) {
      const owner = createHash("sha256").update(studentId).digest("hex");
      const lastUpdatedAt = sharedAt.toISOString();
      const course = (courseNo: string) => ({ courseNo, schoolName: courseNo, meetings: [] });
      const [edited] = history;
      const hidden = "CS9999301";
      const progress = desktopProfilePath(testInfo, "feature-cache/personal/tigersync/courses.json");
      await mkdir(dirname(progress), { recursive: true });
      await writeFile(progress, JSON.stringify({ lastUpdatedAt, data: { owner,
        terms: Object.fromEntries(history.map(({ semester, courseNos }) => [semester, {
          courses: (semester === edited.semester ? [...courseNos.slice(1), hidden] : courseNos).map(course),
          hidden: [], dropped: {},
        }])),
      } }));
      const manual = desktopProfilePath(testInfo, "feature-cache/personal/timetable/manually-added.json");
      await mkdir(dirname(manual), { recursive: true });
      await writeFile(manual, JSON.stringify({ lastUpdatedAt, data: { owner,
        terms: { [edited.semester]: [course(edited.courseNos[0])] },
        hidden: { [edited.semester]: { [hidden]: { kind: "hide" } } },
      } }));
    }
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await desktop.evaluate(({ clipboard }) => {
      let value = "";
      clipboard.writeText = async (text) => { value = text; };
      clipboard.readText = async () => value;
    });
    await page.getByRole("button", { name: "Share class table" }).click();
    const dialog = page.getByRole("dialog", { name: "Share class table" });
    if (history.length) {
      const picker = dialog.getByRole("combobox", { name: "Semester" });
      await picker.selectOption(history[0].semester);
      await dialog.getByRole("button", { name: "Copy link" }).click();
      expect(decodeTimetableShare(await desktop.evaluate(({ clipboard }) => clipboard.readText())).terms)
        .toEqual([history[0]]);
      await picker.selectOption({ label: "All semesters" });
    }
    await dialog.getByRole("button", { name: "Copy link" }).click();
    await expect.poll(() => desktop.evaluate(({ clipboard }) => clipboard.readText())).toBe(new URL(link).href);
    const copied = await desktop.evaluate(({ clipboard }) => clipboard.readText());
    await expect(dialog.getByRole("status")).toHaveText("Link copied");
    const qr = dialog.getByRole("img", { name: "Class table share QR code" });
    await expect(qr).toBeVisible();
    const { data, width, height } = PNG.sync.read(await qr.screenshot());
    const scanned = jsQR(new Uint8ClampedArray(data), width, height);
    expect(scanned?.data).toBe(link);
    expect(new URL(scanned!.data).href).toBe(copied);
    expect(decodeTimetableShare(copied)).toMatchObject({
      studentId, terms: terms.map(({ semester, courseNos }) => ({ semester, courseNos: [...courseNos].sort() })),
    });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
  });
}
