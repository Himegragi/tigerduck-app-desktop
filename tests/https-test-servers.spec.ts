import type { Page } from "@playwright/test";
import type { TLSSocket } from "node:tls";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { issueTestCertificate } from "./fixtures/test-certificates";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"], networkTls: true });

async function signIn(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
  await dialog.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await dialog.getByLabel("Password", { exact: true }).fill(fakePassword);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("a test build signs in to the school over HTTPS", async ({ page, schoolHandler, backendHandler }) => {
  const encrypted: boolean[] = [];
  const schoolLogin = fakeSchoolLogin();
  schoolHandler.respond = (request, response) => {
    encrypted.push((request.socket as TLSSocket).encrypted === true);
    schoolLogin(request, response);
  };
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());

  await signIn(page);
  await expect(page.getByRole("status")).toHaveText("Signed in to NTUST SSO");
  expect(encrypted).not.toContain(false);
  expect(encrypted.length).toBeGreaterThan(0);
});

test("a test build browses bulletins from an HTTPS TigerDuck server", async ({ page, backendHandler }) => {
  const bulletin = {
    id: 105, external_id: "131404", title: "Scholarship", title_clean: "Scholarship applications",
    canonical_org: "student_affairs", content_tags: [], importance: "normal", summary: "",
    source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105", posted_at: "2026-11-25T16:30:00Z",
    is_deleted: false, source: "ntust_general",
  };
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    if (!(request.socket as TLSSocket).encrypted || path !== "/v4/bulletins") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ items: [bulletin], next_cursor: null }));
  };

  await skipStartupLogin(page, "Skip for now");
  await expect(page.getByRole("button", { name: /Scholarship applications/ })).toBeVisible();
});

test("a test build refuses an HTTPS server the test authority did not certify", async ({ page, schoolHandler, testTls }) => {
  const stranger = issueTestCertificate({ subject: "Stranger Root", authority: true });
  testTls.serve("school", issueTestCertificate({ subject: "127.0.0.1", issuer: stranger, hosts: ["127.0.0.1"] }));
  const requests: string[] = [];
  schoolHandler.respond = (request, response) => {
    requests.push(request.url ?? "");
    response.writeHead(404).end();
  };

  await signIn(page);
  await expect(page.getByRole("dialog").getByRole("alert"))
    .toHaveText("Unable to connect. Please check your network connection.");
  expect(requests).toEqual([]);
});
