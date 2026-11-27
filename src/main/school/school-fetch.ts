/**
 * Every request to a school server goes through here, so one TLS policy covers every
 * school host. The Mac app pins these hosts' certificates and leaves the TigerDuck
 * server unpinned; TigerDuck server requests go through `BackendHttp` instead.
 *
 * `url` is the school address the app means. A test build sends the request to the
 * fake school server at `testOrigin` with the same path and query.
 */
export function schoolFetch(url: URL, init: RequestInit, testOrigin: string | undefined): Promise<Response> {
  if (url.protocol !== "https:" || (url.hostname !== "ntust.edu.tw" && !url.hostname.endsWith(".ntust.edu.tw"))) {
    return Promise.reject(new TypeError("Not a school address"));
  }
  if (!testOrigin) return fetch(url, init);

  const target = new URL(testOrigin);
  target.pathname = url.pathname;
  target.search = url.search;
  return fetch(target, init);
}
