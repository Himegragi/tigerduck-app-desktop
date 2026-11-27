import { join } from "node:path";
import type { BackendEndpointState } from "../shared/backend-endpoint";
import { LocalCache } from "./local-cache";

/** The Mac app's production base (AppConstants.productionPushServerURL). */
export const productionBackendEndpoint = "https://api.tigerduck.app/v4";
export const productionBackendRoot = "https://api.tigerduck.app/";

/**
 * Which TigerDuck backend the app talks to (Mac ADR 0022). A base URL names the API version in
 * its last path segment; the backend's own paths start one level up, at the base's root.
 */
export class BackendEndpoint {
  private constructor(
    private readonly storage: LocalCache<string>,
    private readonly defaultBase: string,
    private override: string | undefined,
  ) {}

  /** `testOrigin` is the test build's fake backend, which replaces the production default. */
  static async load(profile: string, testOrigin?: string) {
    const storage = new LocalCache(join(profile, "backend-endpoint.json"),
      (value): value is string => typeof value === "string");
    const defaultBase = testOrigin ? `${testOrigin}/v4` : productionBackendEndpoint;
    return new BackendEndpoint(storage, defaultBase, undefined);
  }

  state(): BackendEndpointState {
    return { effective: this.effective(), saved: this.override ?? null };
  }

  /** Where the backend's paths, such as `/v4/sync`, resolve. */
  root(): string {
    return rootOf(new URL(this.effective()));
  }

  private effective() {
    return this.override ?? this.defaultBase;
  }
}

function pathSegments(base: URL) {
  return base.pathname.split("/").filter(Boolean);
}

/** Drops the base's last path segment, as the Mac health check does. */
function rootOf(base: URL) {
  const segments = pathSegments(base).slice(0, -1);
  return `${base.origin}/${segments.map((segment) => `${segment}/`).join("")}`;
}
