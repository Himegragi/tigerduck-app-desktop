import type { Page } from "@playwright/test";

/**
 * Stops the page's clock at `time`. The clock runs from half a minute earlier until then, because
 * `pauseAt` fails once it has passed the requested time, which a busy computer can take seconds to ask for.
 */
export async function pausePageClockAt(page: Page, time: number | string) {
  const instant = new Date(time).getTime();
  await page.clock.install({ time: instant - 30_000 });
  await page.clock.pauseAt(instant);
}
