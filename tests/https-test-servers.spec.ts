import type { TLSSocket } from "node:tls";
import { expect, signInAndShowBulletins, test } from "./fixtures/bulletins";
import { signInToSchool } from "./fixtures/sign-in";
import { issueTestCertificate } from "./fixtures/test-certificates";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"], networkTls: true });

test("a test build signs in to the school over HTTPS", async ({ page, schoolHandler, backendHandler }) => {
  const encrypted: boolean[] = [];
  const schoolLogin = fakeSchoolLogin();
  schoolHandler.respond = (request, response) => {
    encrypted.push((request.socket as TLSSocket).encrypted === true);
    schoolLogin(request, response);
  };
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());

  await signInToSchool(page);
  await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
  expect(encrypted).not.toContain(false);
  expect(encrypted.length).toBeGreaterThan(0);
});

test("a test build browses bulletins from an HTTPS TigerDuck server", async ({ page, bulletinHandler }) => {
  const bulletin = {
    id: 105, external_id: "131404", title: "Scholarship", title_clean: "Scholarship applications",
    canonical_org: "student_affairs", content_tags: [], importance: "normal", summary: "",
    source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105", posted_at: "2026-11-25T16:30:00Z",
    is_deleted: false, source: "ntust_general",
  };
  bulletinHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    if (!(request.socket as TLSSocket).encrypted || path !== "/v4/bulletins") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ items: [bulletin], next_cursor: null }));
  };

  await signInAndShowBulletins(page);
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

  const login = await signInToSchool(page);
  await expect(login.getByRole("alert"))
    .toHaveText("Unable to connect. Please check your network connection.");
  expect(requests).toEqual([]);
});
