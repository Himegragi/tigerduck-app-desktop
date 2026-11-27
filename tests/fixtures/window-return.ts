import type { Page } from "@playwright/test";
import { expect } from "./network";

/** Fires the window events the operating system sends when the student switches away and back. */
export function switchAwayAndBack(page: Page, times = 1) {
  return page.evaluate((times) => {
    for (let index = 0; index < times; index++) {
      window.dispatchEvent(new FocusEvent("blur"));
      window.dispatchEvent(new FocusEvent("focus"));
    }
  }, times);
}

/** Resolves once a fake server has seen no request for 1.5 seconds of real time, counted from now at the earliest. */
export async function quiet(requests: { at: number }[]) {
  const since = Date.now();
  await expect.poll(() => Date.now() - Math.max(since, requests.at(-1)?.at ?? 0), { intervals: [250] })
    .toBeGreaterThan(1_500);
}
