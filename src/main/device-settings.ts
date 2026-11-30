import { app } from "electron";
import { join } from "node:path";
import { IPC_CHANNELS } from "../shared/desktop-api";
import {
  deviceSettingValidators,
  deviceSettingsAtLaunch,
  deviceSettingsFrom,
  isDeviceSettingKey,
  type DeviceSettingsSnapshot,
} from "../shared/device-settings";
import type { DesktopWindows } from "./desktop-windows";
import { LocalCache } from "./local-cache";

type StoredSettings = Record<string, unknown>;

function isStoredSettings(data: unknown): data is StoredSettings {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}

/**
 * This computer's settings, kept in userData outside the personal caches so they survive sign-out.
 * Fields this version does not know are kept, so another version's settings are not lost.
 */
export class DeviceSettingsStore {
  private readonly listeners = new Set<(settings: DeviceSettingsSnapshot) => void>();

  private constructor(
    private readonly file: LocalCache<StoredSettings>,
    private current: DeviceSettingsSnapshot,
  ) {}

  static async load(): Promise<DeviceSettingsStore> {
    const file = new LocalCache(join(app.getPath("userData"), "device-settings.json"), isStoredSettings);
    // An unreadable file leaves the defaults in use. Each change reads the file again before
    // writing, so a file that cannot be read is never replaced.
    const stored = await file.read().catch((error: unknown) => {
      console.error("Unable to read the device settings", error);
      return undefined;
    });
    return new DeviceSettingsStore(file, { ...deviceSettingsAtLaunch(stored?.data ?? {}), revision: 0 });
  }

  get(): DeviceSettingsSnapshot {
    return this.current;
  }

  async set(key: unknown, value: unknown): Promise<DeviceSettingsSnapshot> {
    if (!isDeviceSettingKey(key) || !deviceSettingValidators[key](value)) {
      throw new Error("Invalid device setting");
    }
    let saved: StoredSettings = {};
    await this.file.update((stored) => (saved = { ...stored, [key]: value }));
    // Only the changed setting takes its saved value: the others keep what this launch started with.
    const previous = this.current;
    const next = deviceSettingsFrom(saved)[key];
    if (JSON.stringify(next) !== JSON.stringify(previous[key])) {
      this.current = { ...previous, [key]: next, revision: previous.revision + 1 };
      this.listeners.forEach((listener) => listener(this.current));
    }
    return this.current;
  }

  onChanged(listener: (settings: DeviceSettingsSnapshot) => void) {
    this.listeners.add(listener);
  }
}

/** Lets every desktop window read and change the device settings, and tells all of them about changes. */
export function registerDeviceSettingsIpc(windows: DesktopWindows, settings: DeviceSettingsStore) {
  windows.handle(IPC_CHANNELS.getDeviceSettings, (args) => {
    if (args.length !== 0) throw new Error("Invalid device settings request");
    return settings.get();
  });
  windows.handle(IPC_CHANNELS.setDeviceSetting, (args) => {
    if (args.length !== 2) throw new Error("Invalid device setting request");
    return settings.set(args[0], args[1]);
  });
  settings.onChanged((current) => windows.broadcast(IPC_CHANNELS.deviceSettingsChanged, current));
}
