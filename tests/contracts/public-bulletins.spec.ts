import { expect, test } from "@playwright/test";
import { BackendHttp } from "../../src/main/backend-http";
import { BulletinClient } from "../../src/main/bulletin-client";

// During the staged rollout both the legacy response and a session requirement are valid.
const http = new BackendHttp();
const client = new BulletinClient(async path => {
  const response = await http.fetch("/v4" + path, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (response.status === 401) throw new SessionRequired();
  expect(response.ok).toBe(true);
  return response.json();
});

class SessionRequired extends Error {}

function requireSession(error: unknown) {
  if (!(error instanceof SessionRequired)) throw error;
}

test("the live feed requires a session or supplies summaries and matching detail", async () => {
  const firstPage = await client.list(null).catch(requireSession);
  if (!firstPage) return;
  const first = firstPage.items[0];
  expect(first).toBeDefined();
  expect(first.title.trim()).not.toBe("");
  expect(first.canonicalOrg).toBeTruthy();

  const detail = await client.detail(first.id);
  expect(detail.id).toBe(first.id);
  expect(detail.body).toBeTruthy();
  expect(new URL(detail.sourceUrl).protocol).toMatch(/^https?:$/);
});

test("the live taxonomy requires a session or supplies publisher and tag labels", async () => {
  const taxonomy = await client.taxonomy().catch(requireSession);
  if (!taxonomy) return;
  const { orgs, tags } = taxonomy;
  expect(orgs).toContainEqual({ id: "student_affairs", label: "學務處" });
  expect(tags).toContainEqual({ id: "scholarship", label: "獎助學金" });
});
