import { expect, test } from "@playwright/test";
import { BulletinClient } from "../../src/main/bulletin-client";

test("the live public feed supplies bulletin summaries and matching detail without credentials", async () => {
  const client = new BulletinClient();
  const firstPage = await client.list(null);
  const first = firstPage.items[0];
  expect(first).toBeDefined();
  expect(first.title.trim()).not.toBe("");
  expect(first.canonicalOrg).toBeTruthy();

  const detail = await client.detail(first.id);
  expect(detail.id).toBe(first.id);
  expect(detail.body).toBeTruthy();
  expect(new URL(detail.sourceUrl).protocol).toMatch(/^https?:$/);
});
