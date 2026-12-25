import type { RequestListener } from "node:http";
import { fakeDeviceRegistration, withFakeTigerDuckLogin } from "./school-login";

/**
 * A TigerSync server that accepts the device and holds no synced data, or answers `failure` while it
 * is set. Other backend requests go to `other` (404 without one).
 */
export function fakeEmptyTigerSync(state: { failure?: number } = {}, other?: RequestListener): RequestListener {
  return withFakeTigerDuckLogin((request, response) => {
    const json = (value: unknown) => {
      request.resume();
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    };
    if (state.failure) {
      request.resume();
      return response.writeHead(state.failure, { "content-type": "application/json" })
        .end(JSON.stringify({ error: "fixture_unavailable" }));
    }
    const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
    if (pathname === "/v4/settings/pen_pals") {
      // The pen_pals document endpoint (#219): never written reads as empty. A suite holding
      // the document itself intercepts this path before delegating here.
      if (request.method === "GET") {
        request.resume();
        return response.writeHead(404, { "content-type": "application/json" })
          .end(JSON.stringify({ error: "settings_document_not_found" }));
      }
      return json({ revision: 1 });
    }
    if (pathname === "/v4/settings/schedule_display") {
      // The real document endpoint (#206): never written reads as empty on the Mac too.
      if (request.method === "GET") {
        request.resume();
        return response.writeHead(404, { "content-type": "application/json" })
          .end(JSON.stringify({ error: "settings_document_not_found" }));
      }
      return json({ revision: 1 });
    }
    if (pathname === "/v4/devices/register") return json(fakeDeviceRegistration);
    if (pathname.endsWith("/preferences")) return json({});
    if (pathname === "/v4/sync/revision") return json({ revision: 1 });
    if (pathname === "/v4/sync/full") return json({
      current_revision: 1, roster_requests: [], courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (pathname === "/v4/sync/courses/upload") return json({ accepted_keys: [] });
    if (other) return other(request, response);
    request.resume();
    response.writeHead(404).end();
  });
}
