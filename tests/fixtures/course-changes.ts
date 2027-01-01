import type { RequestListener } from "node:http";
import { withFakeTigerDuckLogin } from "./school-login";

/** Keep the main process's teaching term independent of the host date and selection catalog. */
export function withTeachingTerm(code: string, respond: RequestListener) {
  return withFakeTigerDuckLogin((request, response) => {
    if (request.url === "/v4/calendar/semesters") {
      return response.end(JSON.stringify({ semesters: [{ code, start: "2026-02-01" }] }));
    }
    return respond(request, response);
  });
}
