import { readFileSync } from "node:fs";
import { join } from "node:path";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { decodeTimetableShare } from "../src/shared/timetable-share";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// Unmodified Mac/Android ADR 0023 vectors. The desktop roster supplies one semester.
const vectors = readFileSync(join(__dirname, "fixtures/share-codes/ClassTableShareCodeVectors.txt"), "utf8");
for (const match of vectors.matchAll(/^(\w+)\r?\nstudent (\w+), shared ([-\d]+) ([\d:]+) Asia\/Taipei\r?\n {2}(\w+): ([^\r\n]+)\r?\n(HTTPS:\/\/[^\s]+)/gm)) {
  const [, name, studentId, day, time, term, codes, link] = match;
  test(`shares the Mac QR code and corresponding clipboard link for ${name}`, async ({ desktop, page, schoolHandler }) => {
    const [courseNo, ...others] = codes.split(" ");
    schoolHandler.respond = fakeTimetable("Course with multiple meetings", {
      studentIds: [studentId], term, courseNo,
      extraCourses: others.map((courseNo) => ({ courseNo, courseName: courseNo, room: "IB-301", node: "M2" })),
    });
    await page.clock.setFixedTime(new Date(`${day}T${time}:00+08:00`));
    await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await desktop.evaluate(({ clipboard }) => {
      let value = "";
      clipboard.writeText = async (text) => { value = text; };
      clipboard.readText = async () => value;
    });
    await page.getByRole("button", { name: "Share class table" }).click();
    const dialog = page.getByRole("dialog", { name: "Share class table" });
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
      studentId, terms: [{ semester: term, courseNos: codes.split(" ").sort() }],
    });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
  });
}
