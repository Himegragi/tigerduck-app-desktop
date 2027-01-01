import type { RequestListener } from "node:http";

export const fakeStudentId = "FIXTURE-STUDENT";

export const fakeTigerDuckSession = {
  access_token: "fixture-access-token",
  refresh_token: "fixture-refresh-token",
  token_type: "Bearer",
  expires_in: 3600,
  user: { id: "fixture-user", student_id: fakeStudentId, display_name: null },
  device_id: "fixture-server-device",
};

/** The backend's answer to `POST /v4/devices/register` without a push token. */
export const fakeDeviceRegistration = { device_id: fakeTigerDuckSession.device_id, push_token_id: null };

export function withFakeTigerDuckLogin(other: RequestListener): RequestListener {
  return (request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      request.resume();
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(fakeTigerDuckSession));
    } else {
      other(request, response);
    }
  };
}
export const fakePassword = " fake+密&=% ";

const sso = "https://ssoam2.ntust.edu.tw";
const courseSelection = "https://courseselection.ntust.edu.tw";
const moodle = "https://moodle2.ntust.edu.tw";
const portal = "https://i.ntust.edu.tw";
const portalReturnUrl = "/connect/authorize/callback?client_id=portal&response_mode=form_post";
const portalLoginPath = `/account/login?${new URLSearchParams({ ReturnUrl: portalReturnUrl })}`;
const loginForm = `<form id="loginForm" action="/account/login">
  <input name="__RequestVerificationToken" value="token&amp;cookie">
  <input name="Username"><input name="Password" type="password">
  <input name="ClientId" value="fixture"><input name="ReturnUrl" value="/authorize?a=1&amp;b=2">
  <input name="Uri" value="fixture-uri">
</form>`;
const mobileToken = Buffer.from("fixture-signature:::fixture-webservice-token:::").toString("base64url");

interface FakeSchoolOptions {
  /** The student IDs the school accepts with `fakePassword`. Defaults to `fakeStudentId` alone. */
  studentIds?: readonly string[];
  rejectMoodleLogin?: boolean;
  mobileToken?: string;
  credentialAction?: string;
  credentialRedirect?: { status: 307 | 308; location: string };
  portalPage?: string;
  englishPortalPage?: string;
}

export function fakeSchoolLogin(options: FakeSchoolOptions = {}): RequestListener {
  const hasPortal = options.portalPage !== undefined || options.englishPortalPage !== undefined;
  return async (request, response) => {
    const url = new URL(request.url ?? "/", sso);
    const origin = request.headers["x-tigerduck-test-school-origin"];
    const cookie = request.headers.cookie ?? "";
    const redirect = (location: string) => response.writeHead(302, { location }).end();
    const html = (body: string) => response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);

    if (request.method === "GET") {
      switch (url.pathname) {
        case "/":
          if (!request.headers["user-agent"]?.includes("Mobile") ||
              !request.headers["user-agent"].includes("Safari")) break;
          if (cookie.includes("sso-session=yes") ||
              (origin === sso && cookie.includes("sso-session=portal"))) return redirect("/Home/Index");
          return redirect(`${sso}/account/login?service=courses`);
        case "/admin/tool/mobile/launch.php":
          if (url.searchParams.get("service") !== "moodle_mobile_app" ||
              url.searchParams.get("urlscheme") !== "moodlemobile" ||
              !/^\d{1,3}$/.test(url.searchParams.get("passport") ?? "") ||
              !request.headers["user-agent"]?.includes("MoodleMobile")) break;
          response.setHeader("Set-Cookie", "moodle-launch=yes; Path=/; Secure; HttpOnly");
          return redirect(`${sso}/account/login?service=moodle`);
        case "/account/login":
          if (url.searchParams.get("ReturnUrl") === portalReturnUrl) {
            if (origin !== sso || !hasPortal) break;
            response.setHeader("Set-Cookie", "portal-antiforgery=yes; Path=/account; Secure; HttpOnly");
            return html(`<form id="loginForm" action="/account/login">
              <input name="__RequestVerificationToken" value="portal&amp;token">
              <input name="ReturnUrl" value="${portalReturnUrl.replaceAll("&", "&amp;")}">
              <input name="Username"><input name="Password" type="password">
            </form>`);
          }
          response.setHeader("Set-Cookie", "antiforgery=yes; Path=/account; Secure; HttpOnly");
          return html(loginForm.replace('action="/account/login"',
            `action="${options.credentialAction ?? `/account/login${url.search}`}"`));
        case "/student":
        case "/EN/student": {
          const page = url.pathname === "/EN/student" ? options.englishPortalPage : options.portalPage;
          if (origin !== portal || page === undefined) break;
          if (cookie === "portal-session=yes") return html(page);
          return redirect(`${sso}${portalLoginPath}`);
        }
        case "/connect/authorize/callback":
          if (origin !== sso || !hasPortal || !cookie.includes("sso-session=portal") ||
              `${url.pathname}${url.search}` !== portalReturnUrl) break;
          return html(`<form method="post" action="${portal}/portal-callback">
            <input name="code" value="portal-code"><input name="state" value="portal-state">
            <input name="iss" value="${sso}">
          </form>`);
        case "/course-authorize":
          return html(`<form method="post" action="${courseSelection}/course-callback">
            <input name="code" value="course-code"><input name="state" value="course-state">
            <input name="iss" value="${sso}">
          </form>`);
        case "/courses":
          return html("<h1>Course selection</h1>");
        case "/authorize":
          return html(`<form method="post" action="${moodle}/auth/oidc/">
            <input name="code" value="fixture-code"><input name="state" value="fixture-state">
            <input name="iss" value="${sso}">
          </form>`);
        case "/mobile-result":
          return html(`<script>location.href = "moodlemobile://token=${options.mobileToken ?? mobileToken}";</script>`);
      }
    }

    if (request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      if (url.pathname === "/account/login" && fields.get("ReturnUrl") === portalReturnUrl) {
        if (origin !== sso || !hasPortal ||
            !cookie.includes("portal-antiforgery=yes") ||
            fields.get("__RequestVerificationToken") !== "portal&token" ||
            !(options.studentIds ?? [fakeStudentId]).includes(fields.get("Username") ?? "") ||
            fields.get("Password") !== fakePassword || fields.get("captcha") !== "" ||
            request.headers.origin !== sso || request.headers.referer !== `${sso}${portalLoginPath}`) {
          return response.writeHead(400).end();
        }
        response.setHeader("Set-Cookie", "sso-session=portal; Path=/; Secure; HttpOnly");
        return redirect(portalReturnUrl);
      }
      if (url.pathname === "/portal-callback" && origin === portal && hasPortal && !cookie &&
          fields.get("code") === "portal-code" && fields.get("state") === "portal-state" &&
          fields.get("iss") === sso && !fields.has("Username") && !fields.has("Password")) {
        response.setHeader("Set-Cookie", "portal-session=yes; Path=/; Secure; HttpOnly");
        return redirect(options.portalPage === undefined ? "/EN/student" : "/student");
      }
      if (url.pathname === "/account/login" &&
          cookie === "antiforgery=yes" &&
          fields.get("__RequestVerificationToken") === "token&cookie" &&
          fields.get("captcha") === "") {
        if (!(options.studentIds ?? [fakeStudentId]).includes(fields.get("Username") ?? "") ||
            fields.get("Password") !== fakePassword) {
          return html(`<div class="validation-summary-errors">Login rejected</div>${loginForm}`);
        }
        if (options.credentialRedirect) {
          const { status, location } = options.credentialRedirect;
          return response.writeHead(status, { location }).end();
        }
        if (url.searchParams.get("service") === "courses") {
          response.setHeader("Set-Cookie", "sso-session=yes; Path=/; Secure; HttpOnly");
          return redirect("/course-authorize");
        }
        if (url.searchParams.get("service") === "moodle" &&
            fields.get("ClientId") === "fixture" &&
            fields.get("ReturnUrl") === "/authorize?a=1&b=2" &&
            fields.get("Uri") === "fixture-uri" &&
            fields.get("cf-turnstile-response") === "" &&
            fields.get("h-captcha-response") === "" &&
            fields.get("g-recaptcha-response") === "" &&
            request.headers.origin === sso &&
            request.headers.referer === `${sso}/account/login?service=moodle`) {
          if (options.rejectMoodleLogin) return html('<p class="validation-summary-errors">Login rejected</p>');
          return redirect("/authorize");
        }
      }
      if (url.pathname === "/course-callback" && !cookie &&
          fields.get("code") === "course-code" && fields.get("state") === "course-state" &&
          fields.get("iss") === sso && !fields.has("Password")) {
        return redirect("/courses");
      }
      if (url.pathname === "/auth/oidc/" && cookie === "moodle-launch=yes" &&
          fields.get("code") === "fixture-code" && fields.get("state") === "fixture-state" &&
          fields.get("iss") === sso && !fields.has("Password")) {
        return redirect("/mobile-result");
      }
    }
    response.writeHead(400).end();
  };
}
