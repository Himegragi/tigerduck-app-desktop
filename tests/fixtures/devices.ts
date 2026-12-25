import type { RequestListener, ServerResponse } from "node:http";
import { json as readJson } from "node:stream/consumers";
import { fakeDeviceRegistration, fakeTigerDuckSession } from "./school-login";
import { fakeEmptyTigerSync } from "./tigersync";

interface Refusal {
  status: number;
  error: string;
}

/**
 * A TigerDuck backend that keeps each student's devices and sessions as the real one does
 * (server/routes/user_devices.py): a sign-in or a registration brings the device back, and deleting
 * it ends every session of that student on it. A sign-in also ends the student's sessions from before
 * (server/auth/service.py, `_end_device_sessions`). The real one may drop an earlier student's device
 * when another registers it (`_sign_out_previous_student`); this one leaves that to the app.
 */
export function fakeDeviceBackend() {
  const tigerSync = fakeEmptyTigerSync();
  const sessions = new Map<string, { studentId: string; refreshToken: string }>();
  let issued = 0;
  const issue = (studentId: string) => {
    issued += 1;
    const tokens = { access_token: `access-${issued}`, refresh_token: `refresh-${issued}` };
    sessions.set(tokens.access_token, { studentId, refreshToken: tokens.refresh_token });
    return { ...fakeTigerDuckSession, ...tokens };
  };
  const endSessions = (studentId: string) => {
    for (const [live, session] of sessions) if (session.studentId === studentId) sessions.delete(live);
  };
  const backend = {
    /** The devices each student sees in their list, as `student client-device-id`. */
    devices: new Set<string>(),
    /** Every sign-in, registration, refresh and removal that arrived, in order. */
    calls: [] as string[],
    registrations: [] as unknown[],
    /** Closes every connection without an answer. */
    down: false,
    /** The sign-ins, registrations, refreshes and removals closed that way. */
    turnedAway: 0,
    refuseLogin: undefined as Refusal | undefined,
    refusePreferences: undefined as Refusal | undefined,
    refuseRegistration: undefined as Refusal | undefined,
    refuseRemoval: undefined as Refusal | undefined,
    refuseRefresh: undefined as Refusal | undefined,
    /** Closes the connection of a refresh after taking it. */
    dropRefresh: false,
    /** Closes the connection of a sign-in after carrying it out, or answers it as a gateway that gave up. */
    loseLogin: undefined as "drop" | Refusal | undefined,
    /** Holds the answer to the next sign-in, already carried out, until the test calls `release`. */
    holdLogin: false,
    /** Holds the next removal until the test calls `release`. It is lost if the app has gone by then. */
    holdRemoval: false,
    release: undefined as (() => void) | undefined,
    /** Ends every session of the student, as removing the device from another one does. */
    endSessions,
    respond: (async (request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      const owned = pathname.startsWith("/v4/auth/") || pathname === "/v4/devices/register" ||
        request.method === "DELETE" || pathname === "/v3/auth/logout";
      if (backend.down) {
        if (owned) backend.turnedAway += 1;
        return request.socket.destroy();
      }
      const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
      if (!owned && token && !sessions.has(token)) {
        request.resume();
        return refuse(response, { status: 401, error: "session_revoked" });
      }
      if (pathname.endsWith("/preferences")) {
        const preferences: unknown = await readJson(request);
        if (backend.refusePreferences) return refuse(response, backend.refusePreferences);
        return send(response, 200, preferences);
      }
      if (!owned) return tigerSync(request, response);
      const call = `${request.method} ${pathname.replace(/[0-9a-f-]{36}$/, ":id")}`;
      if (request.method === "DELETE") request.resume();
      const body = request.method === "POST" && pathname !== "/v3/auth/logout"
        ? await readJson(request) as Record<string, unknown> : {};
      if (pathname === "/v4/auth/login") {
        backend.calls.push(call);
        if (backend.refuseLogin) return refuse(response, backend.refuseLogin);
        const { student_id: studentId, device_info: device } = body as {
          student_id: string; device_info: { client_device_id: string };
        };
        backend.devices.add(`${studentId} ${device.client_device_id}`);
        endSessions(studentId);
        const session = issue(studentId);
        if (backend.loseLogin === "drop") return request.socket.destroy();
        if (backend.loseLogin) return refuse(response, backend.loseLogin);
        if (backend.holdLogin) {
          backend.holdLogin = false;
          await new Promise<void>((resolve) => { backend.release = resolve; });
        }
        return send(response, 200, session);
      }
      if (pathname === "/v4/auth/refresh") {
        backend.calls.push(`${call} ${String(body.refresh_token)}`);
        if (backend.dropRefresh) return request.socket.destroy();
        if (backend.refuseRefresh) return refuse(response, backend.refuseRefresh);
        const [live, session] = [...sessions].find(([, { refreshToken }]) => refreshToken === body.refresh_token) ?? [];
        if (!live || !session) return refuse(response, { status: 401, error: "session_revoked" });
        sessions.delete(live);
        return send(response, 200, issue(session.studentId));
      }
      const studentId = sessions.get(token)?.studentId;
      backend.calls.push(`${call} ${token}`);
      if (!studentId) return refuse(response, { status: 401, error: "session_revoked" });
      if (pathname === "/v4/devices/register") {
        backend.registrations.push(body);
        if (backend.refuseRegistration) return refuse(response, backend.refuseRegistration);
        backend.devices.add(`${studentId} ${String(body.client_device_id)}`);
        return send(response, 200, fakeDeviceRegistration);
      }
      if (request.method !== "DELETE") return response.writeHead(404).end();
      if (backend.holdRemoval) {
        backend.holdRemoval = false;
        await new Promise<void>((resolve) => { backend.release = resolve; });
        if (request.socket.destroyed) return;
      }
      if (backend.refuseRemoval) return refuse(response, backend.refuseRemoval);
      if (!backend.devices.delete(`${studentId} ${pathname.split("/").at(-1)}`)) {
        return refuse(response, { status: 404, error: "device_not_found" });
      }
      endSessions(studentId);
      return response.writeHead(204).end();
    }) as RequestListener,
  };
  return backend;
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function refuse(response: ServerResponse, { status, error }: Refusal) {
  send(response, status, { error, message: "Refused." });
}
