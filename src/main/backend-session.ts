import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BackendSignInError } from "../shared/desktop-api";
import { LocalCache } from "./local-cache";

const productionOrigin = "https://api.tigerduck.app";
const deviceIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

interface MoodleSignIn {
  studentId: string;
  moodleToken: { wstoken: string; privateToken?: string };
}

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

function parseTokenPair(value: Record<string, unknown>): TokenPair {
  const { access_token, refresh_token, expires_in, token_type } = value;
  if (typeof access_token !== "string" || !access_token ||
      typeof refresh_token !== "string" || !refresh_token ||
      typeof expires_in !== "number" || !Number.isSafeInteger(expires_in) || expires_in < 0 ||
      token_type !== "Bearer") {
    throw new Error("Invalid TigerDuck session response");
  }
  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: Date.now() + expires_in * 1_000,
  };
}

export class BackendSession {
  private readonly installId: LocalCache<string>;
  private session: (TokenPair & { studentId: string; deviceId: string }) | undefined;

  constructor(
    profile: string,
    private readonly appVersion: string,
    private readonly origin = productionOrigin,
  ) {
    this.installId = new LocalCache(join(profile, "client-device-id.json"),
      (value): value is string => typeof value === "string" && deviceIdPattern.test(value));
  }

  async signIn({ studentId, moodleToken }: MoodleSignIn): Promise<BackendSignInError | undefined> {
    try {
      await this.installId.update((id) => id ? undefined : randomUUID());
      const clientDeviceId = (await this.installId.read())?.data;
      if (!clientDeviceId) return "backend-unavailable";

      const response = await this.postAuth("login", {
        student_id: studentId,
        moodle_token: moodleToken.wstoken,
        moodle_private_token: moodleToken.privateToken,
        device_info: {
          client_device_id: clientDeviceId,
          platform: process.platform === "win32" ? "windows" : "linux",
          app_version: this.appVersion,
        },
      });
      const value = await response.json() as Record<string, unknown>;
      if (!response.ok) {
        if (value.error === "moodle_unreachable") return "moodle-unreachable";
        if (value.error === "moodle_verification_failed") return "moodle-verification-failed";
        return "backend-unavailable";
      }
      if (typeof value.device_id !== "string" || !value.device_id) return "backend-unavailable";
      this.session = { ...parseTokenPair(value), studentId, deviceId: value.device_id };
    } catch {
      return "backend-unavailable";
    }
  }

  async detach(): Promise<string | undefined> {
    const accessToken = this.session?.accessToken;
    this.session = undefined;
    return accessToken;
  }

  async signOut(): Promise<void> {
    const accessToken = await this.detach();
    if (!accessToken) return;

    try {
      // Auth logout is mounted in v3 and accepts the same session tokens as v4.
      const response = await fetch(new URL("/v3/auth/logout", this.origin), {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      });
      await response.body?.cancel();
      if (!response.ok) console.warn("TigerDuck session revocation failed");
    } catch {
      // Local sign-out still succeeds when the server is unreachable.
      console.warn("TigerDuck session revocation failed");
    }
  }

  private postAuth(operation: "login", body: object) {
    return fetch(new URL(`/v4/auth/${operation}`, this.origin), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  }
}
