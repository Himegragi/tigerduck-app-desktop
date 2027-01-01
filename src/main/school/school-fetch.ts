import type { SchoolTlsPins } from "./school-tls-pins";

let pins: SchoolTlsPins | undefined;

/** Every school request from now on connects only through `schoolPins`. */
export function pinSchoolCertificates(schoolPins: SchoolTlsPins) {
  pins = schoolPins;
}

/** An https address under ntust.edu.tw, any port: the hosts the school pins cover, like Mac's `isSchoolTarget`. */
export function isSchoolHost(url: URL) {
  return url.protocol === "https:" && (url.hostname === "ntust.edu.tw" || url.hostname.endsWith(".ntust.edu.tw"));
}

/**
 * Every request to a school server goes through here, so one TLS policy covers every
 * school host. The Mac app pins these hosts' certificates and leaves the TigerDuck
 * server unpinned; TigerDuck server requests go through `BackendHttp` instead.
 *
 * `url` is the school address the app means, and its host picks the pins. A test build
 * sends the request to the fake school server at `testOrigin` with the same path and query.
 */
export function schoolFetch(url: URL, init: RequestInit, testOrigin: string | undefined): Promise<Response> {
  if (!isSchoolHost(url)) {
    return Promise.reject(new TypeError("Not a school address"));
  }
  if (!pins) return Promise.reject(new Error("School certificate pins are not ready"));

  let target = url;
  if (testOrigin) {
    target = new URL(testOrigin);
    target.pathname = url.pathname;
    target.search = url.search;
    // The fake server handles multiple school origins on one local address.
    const headers = new Headers(init.headers);
    headers.set("x-tigerduck-test-school-origin", url.origin);
    init = { ...init, headers };
  }
  // Only a test build's fake school server speaks plain HTTP, and it has no certificate to pin.
  if (target.protocol !== "https:") return fetch(target, init);
  return fetch(target, { ...init, dispatcher: pins.dispatcher(url.hostname) } as RequestInit);
}
