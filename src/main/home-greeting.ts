import { app } from "electron";
import { join } from "node:path";
import { greetingHash, type GreetingRule, type HomeGreetingCopy } from "../shared/home-greeting";
import { IPC_CHANNELS } from "../shared/desktop-api";
import type { BackendEndpoint } from "./backend-endpoint";
import type { BackendHttp } from "./backend-http";
import type { BackendSession } from "./backend-session";
import type { DesktopWindows } from "./desktop-windows";
import { LocalCache } from "./local-cache";

interface StoredCopy {
  backend: string;
  rules: GreetingRule[];
  etag: string | null;
  fetchedAt: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalText(value: unknown): value is string | null | undefined {
  return value == null || typeof value === "string";
}

function isRule(value: unknown): value is GreetingRule {
  return isRecord(value) && Number.isSafeInteger(value.id) && Number.isSafeInteger(value.weight) &&
    typeof value.start === "string" && typeof value.end === "string" &&
    // As on Mac, an integer outside ISO 1 to 7 only keeps its own day from matching.
    Array.isArray(value.weekdays) && value.weekdays.every((day) => Number.isInteger(day)) &&
    isOptionalText(value.date_from) && isOptionalText(value.date_to) &&
    typeof value.text_zh === "string" && typeof value.text_en === "string";
}

function isRules(value: unknown): value is GreetingRule[] {
  return Array.isArray(value) && value.every(isRule);
}

function isStoredCopy(value: unknown): value is StoredCopy {
  return isRecord(value) && typeof value.backend === "string" && Number.isFinite(value.fetchedAt) &&
    isRules(value.rules) && (value.etag === null || typeof value.etag === "string");
}

export function registerHomeGreeting(
  windows: DesktopWindows, http: BackendHttp, backend: BackendSession, endpoint: BackendEndpoint,
) {
  const cache = new LocalCache(join(app.getPath("userData"), "feature-cache", "app-home.json"), isStoredCopy);
  let root = http.currentRoot();
  let readSavedCopy = true;
  let stored: StoredCopy | undefined;
  let pending: { controller: AbortController; result: Promise<void> } | undefined;
  let copy: HomeGreetingCopy | undefined;
  windows.handle(IPC_CHANNELS.getHomeGreeting, (args) => {
    if (args.length !== 0) throw new Error("Invalid Home greeting request");
    return copy;
  });
  windows.handle(IPC_CHANNELS.refreshHomeGreeting, (args) => {
    if (args.length !== 0) throw new Error("Invalid Home greeting refresh");
    return refresh();
  });

  function publish(value: StoredCopy, deviceSeed: number) {
    copy = { rules: value.rules, fetchedAt: value.fetchedAt, deviceSeed };
    windows.send("main", IPC_CHANNELS.homeGreetingChanged, copy);
  }

  async function fetchCopy(requestRoot: string, controller: AbortController) {
    const cached = stored ?? (readSavedCopy ? (await cache.read().catch(() => undefined))?.data : undefined);
    const previous = cached?.backend === requestRoot ? cached : undefined;
    const deviceId = await backend.clientDeviceId();
    if (controller.signal.aborted) return;
    const deviceSeed = greetingHash(`${deviceId}|`);
    if (previous && stored !== previous) {
      stored = previous;
      publish(previous, deviceSeed);
    }

    const query = new URLSearchParams({
      platform: process.platform === "win32" ? "windows" : "linux",
      app_version: app.getVersion(),
    });
    const fetchedAt = Date.now();
    const response = await http.fetch(`/v4/app-home?${query}`, {
      headers: previous?.etag ? { "If-None-Match": previous.etag } : undefined,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    }, requestRoot);
    let next: StoredCopy;
    if (response.status === 304 && previous) {
      next = { ...previous, fetchedAt };
    } else {
      if (!response.ok) return;
      const body: unknown = await response.json();
      if (!isRecord(body) || !isRules(body.greetings)) return;
      next = { backend: requestRoot, rules: body.greetings, etag: response.headers.get("etag"), fetchedAt };
    }
    if (controller.signal.aborted) return;
    stored = next;
    // A valid response can still be shown if persisting it fails.
    await cache.write(next).catch(() => {});
    if (!controller.signal.aborted) publish(next, deviceSeed);
  }

  function refresh() {
    if (pending) return pending.result;
    const controller = new AbortController();
    const result = fetchCopy(root, controller).catch(() => {
      // Offline or unavailable: the last successful copy keeps its original freshness.
    }).finally(() => {
      if (pending?.controller === controller) pending = undefined;
    });
    pending = { controller, result };
    return result;
  }

  endpoint.onChange(() => {
    const nextRoot = http.currentRoot();
    if (root === nextRoot) return;
    root = nextRoot;
    pending?.controller.abort();
    pending = undefined;
    stored = undefined;
    copy = undefined;
    readSavedCopy = false;
    windows.send("main", IPC_CHANNELS.homeGreetingChanged, undefined);
    void cache.clear().catch(() => {});
    refresh();
  });
  refresh();
  app.on("browser-window-focus", refresh);
}
