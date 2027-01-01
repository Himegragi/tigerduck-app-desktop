import type { RequestListener } from "node:http";
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto";
import type { Page } from "@playwright/test";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { version } from "../package.json";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { assignmentTitles } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { withSchoolCalendar } from "./fixtures/school-calendar";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { issueTestCertificate } from "./fixtures/test-certificates";
import { ntustPins, pinDocumentPath, signPinDocument, spkiPin } from "./fixtures/tls-pins";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

test.use({ systemLanguages: ["en-US"], networkTls: true });

const signedIn = /^Signed in to NTUST SSO$/;
const unreachable = "Unable to connect. Please check your network connection.";

/** Answers the school sign-in and records every request that reached the school server. */
function recordSchool(handler: { respond: RequestListener }) {
  const requests: string[] = [];
  const school = fakeSchoolLogin();
  handler.respond = (request, response) => {
    requests.push(request.url ?? "");
    school(request, response);
  };
  return requests;
}

/** A key the pins name that no certificate here uses, so the served chain no longer matches. */
function unusedPin() {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64");
}

/** Resolves once the app has saved `segments` in its profile, so a relaunch can read it. */
async function saved(testInfo: Parameters<typeof desktopProfilePath>[0], ...segments: string[]) {
  await expect.poll(() => access(desktopProfilePath(testInfo, ...segments)).then(() => true, () => false)).toBe(true);
}

// The first request of a school sign-in goes to course selection.
const firstHost = "courseselection.ntust.edu.tw";

const certificateChanged = (page: Page) => page.getByRole("alertdialog", { name: "Certificate changed" });

test("a rejected Moodle certificate ends the assignment read immediately", async ({
  desktopOptions, backendHandler, schoolHandler, testTls,
}, testInfo) => {
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  const live = fakeAssignmentSchool();
  let reads = 0;
  schoolHandler.respond = (request, response) => {
    // Every refresh gets a new connection and must check the certificate again.
    response.setHeader("connection", "close");
    if (request.url?.includes("wsfunction=core_webservice_get_site_info")) reads++;
    return live(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const status = page.getByRole("button", { name: "Sync status" });
    await expect(refresh).toBeEnabled();
    await expect(status).toHaveCount(0);
    expect(reads).toBe(1);

    const other = issueTestCertificate({ subject: "Other test root", authority: true });
    const changed = issueTestCertificate({ subject: "127.0.0.1", issuer: other, hosts: ["127.0.0.1"] });
    testTls.serve("school", changed, [other]);
    await refresh.click();
    await expect(status).toHaveAccessibleDescription("Failed");
    expect(reads).toBe(1);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.parse("2026-07-01T10:00:00Z") });
});

test("a rejected school calendar certificate ends the read immediately", async ({
  desktopOptions, backendHandler, schoolHandler, testTls,
}, testInfo) => {
  backendHandler.respond = fakeEmptyTigerSync({}, (request, response) => {
    if (request.url === "/links/ntust-calendar") {
      return response.writeHead(307, { location: "https://www.academic.ntust.edu.tw/p/404-1048-78935.php" }).end();
    }
    return fakeTeachingTerm(request, response);
  });
  const school = withSchoolCalendar(fakeAssignmentSchool());
  schoolHandler.respond = (request, response) => {
    response.setHeader("connection", "close");
    return school(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.setFixedTime(new Date("2026-02-16T03:00:00Z"));
    await signInToSchool(page);
    await page.getByRole("button", { name: "Calendar", exact: true }).click();
    const event = page.getByText("Registration", { exact: true });
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await expect(event).toBeVisible();
    await expect(refresh).toBeEnabled();

    const other = issueTestCertificate({ subject: "Untrusted calendar root", authority: true });
    const certificate = issueTestCertificate({ subject: "Calendar fixture", issuer: other, hosts: ["127.0.0.1"] });
    testTls.serve("school", certificate, [other]);
    await refresh.click();
    await expect(page.getByRole("alert").filter({ hasText: /server response/i })).toBeVisible();
    await expect(event).toBeVisible();
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 1, 16) });
});

test.describe("a school certificate the pins list", () => {
  test("connects normally", async ({ page, schoolHandler, backendHandler }) => {
    const requests = recordSchool(schoolHandler);
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());

    await signInToSchool(page);
    await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
    expect(requests.length).toBeGreaterThan(0);
    await expect(certificateChanged(page)).toHaveCount(0);
  });

  test("connects through a pinned intermediate", async ({ page, schoolHandler, backendHandler, testTls }) => {
    const intermediate = issueTestCertificate({ subject: "TigerDuck Test CA", issuer: testTls.authority, authority: true });
    const leaf = issueTestCertificate({ subject: "127.0.0.1", issuer: intermediate, hosts: ["127.0.0.1"] });
    testTls.serve("school", leaf, [intermediate]);
    testTls.pinDocument = testTls.signPins({ pinSets: [ntustPins(spkiPin(intermediate.certificate))] });
    recordSchool(schoolHandler);
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());

    await signInToSchool(page);
    await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
  });
});

test.describe("without a pin document", () => {
  // Hooks run before the app launches, so its first fetch already finds no document.
  test.beforeEach(({ testTls }) => {
    testTls.pinDocument = undefined;
  });

  test("refuses a school certificate the built-in pins do not list, without asking", async ({ page, schoolHandler }) => {
    const requests = recordSchool(schoolHandler);

    const login = await signInToSchool(page);
    await expect(login.getByRole("alert")).toHaveText(unreachable);
    expect(requests).toEqual([]);
    await expect(certificateChanged(page)).toHaveCount(0);
  });

  test("fetches the document again past caches before refusing, letting the held connection through", async ({
    page, schoolHandler, backendHandler, testTls,
  }) => {
    // Like a CDN that still caches the old answer: only a request past caches gets the new document.
    const document = testTls.signPins({ pinSets: [ntustPins(spkiPin(testTls.authority.certificate))] });
    const login = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    backendHandler.respond = (request, response) => {
      if (request.url !== pinDocumentPath) return login(request, response);
      if (request.headers["cache-control"] !== "no-cache") return response.writeHead(404).end();
      response.writeHead(200, { "content-type": "application/json" }).end(document);
    };
    recordSchool(schoolHandler);

    await signInToSchool(page);
    await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
  });

  test("keeps the pin document it saved before", async ({ schoolHandler, backendHandler, testTls, desktopOptions }, testInfo) => {
    recordSchool(schoolHandler);
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    testTls.pinDocument = testTls.signPins({ pinSets: [ntustPins(spkiPin(testTls.authority.certificate))] });
    await withDesktop(() => saved(testInfo, "tls-pins", "document.json"), testInfo, desktopOptions);

    testTls.pinDocument = undefined;
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
    }, testInfo, desktopOptions);
  });

  test("keeps a newer saved pin document it could not read at launch over an older one fetched later", async ({
    schoolHandler, backendHandler, testTls, desktopOptions,
  }, testInfo) => {
    recordSchool(schoolHandler);
    const login = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    backendHandler.respond = login;
    const older = testTls.signPins({ pinSets: [ntustPins(unusedPin())] });
    const newer = testTls.signPins({ pinSets: [ntustPins(spkiPin(testTls.authority.certificate))] });
    const file = desktopProfilePath(testInfo, "tls-pins", "document.json");
    testTls.pinDocument = newer;
    await withDesktop(() => saved(testInfo, "tls-pins", "document.json"), testInfo, desktopOptions);
    testTls.pinDocument = undefined;

    // The saved copy cannot be read while the app launches, and becomes readable before the
    // server answers with an older document.
    const stored = await readFile(file, "utf8");
    await rm(file);
    await mkdir(file);
    const { promise: requested, resolve: request } = Promise.withResolvers<void>();
    const { promise: answer, resolve: release } = Promise.withResolvers<void>();
    backendHandler.respond = (request_, response) => {
      if (request_.url !== pinDocumentPath) return login(request_, response);
      request();
      void answer.then(() => response.writeHead(200, { "content-type": "application/json" }).end(older));
    };
    await withDesktop(async (desktop) => {
      await requested;
      await rm(file, { recursive: true });
      await writeFile(file, stored);
      release();
      const page = await desktop.firstWindow();
      // The older document refuses the school, so it has been read by the time this shows.
      await expect((await signInToSchool(page)).getByRole("alert")).toHaveText(unreachable);
    }, testInfo, desktopOptions);

    backendHandler.respond = login;
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
    }, testInfo, desktopOptions);
  });
});

test.describe("a pin document signed by a key the app does not know", () => {
  test.beforeEach(({ testTls }) => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const authorityPin = spkiPin(testTls.authority.certificate);
    testTls.pinDocument = signPinDocument(privateKey, { pinSets: [ntustPins(authorityPin)], promptRoots: [authorityPin] });
  });

  test("is ignored", async ({ page, schoolHandler }) => {
  const requests = recordSchool(schoolHandler);

  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText(unreachable);
  expect(requests).toEqual([]);
  await expect(certificateChanged(page)).toHaveCount(0);
  });
});

test.describe("a changed school certificate under a root the pin document does not list", () => {
  test.beforeEach(({ testTls }) => {
    testTls.pinDocument = testTls.signPins({ pinSets: [ntustPins(unusedPin())], promptRoots: [unusedPin()] });
  });

  test("is refused without asking", async ({ page, schoolHandler }) => {
    const requests = recordSchool(schoolHandler);

    const login = await signInToSchool(page);
    await expect(login.getByRole("alert")).toHaveText(unreachable);
    expect(requests).toEqual([]);
    await expect(certificateChanged(page)).toHaveCount(0);
  });
});

test.describe("a changed school certificate", () => {
  test.beforeEach(({ testTls }) => {
    const authorityPin = spkiPin(testTls.authority.certificate);
    testTls.pinDocument = testTls.signPins({ pinSets: [ntustPins(unusedPin())], promptRoots: [authorityPin] });
  });

  test("asks with the host and issuer before any request is sent", async ({ page, schoolHandler }) => {
    const requests = recordSchool(schoolHandler);

    await signInToSchool(page);
    const prompt = certificateChanged(page);
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText("The website's certificate doesn't match the one on record");
    await expect(prompt.getByText(firstHost, { exact: true })).toBeVisible();
    await expect(prompt.getByText("Issued by TigerDuck Test Root", { exact: true })).toBeVisible();
    expect(requests).toEqual([]);
  });

  test("Cancel sends nothing and does not ask again until the next launch", async ({ page, schoolHandler }) => {
    const requests = recordSchool(schoolHandler);

    const login = await signInToSchool(page);
    await certificateChanged(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(certificateChanged(page)).toHaveCount(0);
    await expect(login.getByRole("alert")).toHaveText(unreachable);

    await signInToSchool(page);
    await expect(login.getByRole("alert")).toHaveText(unreachable);
    await expect(certificateChanged(page)).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test("Continue lets later connections through", async ({ page, schoolHandler, backendHandler }) => {
    const requests = recordSchool(schoolHandler);
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());

    const login = await signInToSchool(page);
    await certificateChanged(page).getByRole("button", { name: "Continue", exact: true }).click();
    await expect(certificateChanged(page)).toHaveCount(0);
    await expect(login.getByRole("alert")).toHaveText(unreachable);
    expect(requests).toEqual([]);

    await signInToSchool(page);
    await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
    expect(requests.length).toBeGreaterThan(0);
  });

  test("stays trusted after Continue when this version launches again", async ({
    schoolHandler, backendHandler, desktopOptions,
  }, testInfo) => {
    recordSchool(schoolHandler);
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await certificateChanged(page).getByRole("button", { name: "Continue", exact: true }).click();
      await expect(certificateChanged(page)).toHaveCount(0);
      await saved(testInfo, "tls-pins", "acceptances.json");
    }, testInfo, desktopOptions);

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await expect(page.getByRole("status").filter({ hasText: signedIn })).toBeVisible();
      await expect(certificateChanged(page)).toHaveCount(0);
    }, testInfo, desktopOptions);
  });

  test("Continue keeps acceptances the app could not read at launch", async ({
    schoolHandler, backendHandler, desktopOptions,
  }, testInfo) => {
    recordSchool(schoolHandler);
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const file = desktopProfilePath(testInfo, "tls-pins", "acceptances.json");
    const earlier = { setId: "ntust", spkis: [unusedPin()], buildNumber: version, acceptedAt: new Date().toISOString() };
    // The saved acceptances cannot be read while the app launches, and become readable before Continue.
    await mkdir(file, { recursive: true });
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await expect(certificateChanged(page)).toBeVisible();
      await rm(file, { recursive: true });
      await writeFile(file, JSON.stringify({ data: [earlier], lastUpdatedAt: earlier.acceptedAt }));
      await certificateChanged(page).getByRole("button", { name: "Continue", exact: true }).click();
      await expect(certificateChanged(page)).toHaveCount(0);

      await expect.poll(async () => {
        const { data } = JSON.parse(await readFile(file, "utf8")) as { data: { spkis: string[] }[] };
        return data.map(({ spkis }) => spkis);
      }).toEqual([earlier.spkis, [expect.any(String)]]);
    }, testInfo, desktopOptions);
  });

  test("shows the served certificates in its details", async ({ page, schoolHandler, testTls }) => {
    const leaf = issueTestCertificate({ subject: "127.0.0.1", issuer: testTls.authority, hosts: ["127.0.0.1"] });
    testTls.serve("school", leaf);
    recordSchool(schoolHandler);
    const fingerprint = (pem: string) => new X509Certificate(pem).fingerprint256.replaceAll(":", " ");

    await signInToSchool(page);
    const prompt = certificateChanged(page);
    await prompt.getByRole("button", { name: "Details" }).click();
    await expect(prompt.getByRole("button", { name: "Details" })).toHaveAttribute("aria-expanded", "true");
    await expect(prompt).toContainText(
      `${firstHost}'s certificate differs from the one TigerDuck has on record`);
    await expect(prompt).toContainText("for every site under ntust.edu.tw.");

    await prompt.getByRole("button", { name: "View certificate" }).click();
    await expect(prompt.getByRole("heading", { name: "Certificates" })).toBeVisible();
    const served = prompt.getByRole("region", { name: firstHost });
    await expect(served.getByRole("definition").first()).toHaveText("127.0.0.1");
    await expect(served).toContainText("TigerDuck Test Root");
    await expect(served).toContainText(fingerprint(leaf.certificate));
    const root = prompt.getByRole("region", { name: "Root" });
    await expect(root).toContainText(fingerprint(testTls.authority.certificate));

    await prompt.getByRole("button", { name: "Back" }).click();
    await expect(prompt.getByRole("button", { name: "View certificate" })).toBeVisible();
  });
});
