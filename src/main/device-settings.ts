import { app } from "electron";
import { join } from "node:path";
import { IPC_CHANNELS } from "../shared/desktop-api";
import {
  deviceSettingValidators,
  deviceSettingsAtLaunch,
  deviceSettingsFrom,
  isDeviceSettingKey,
  isScheduleDisplaySettingKey,
  type DeviceSettingsSnapshot,
  type ScheduleDisplaySettingKey,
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

  /**
   * Records a synced display choice (Mac: `ScheduleDisplay.set`) instead of writing it as a plain
   * device setting. The handler stamps and saves the student's `schedule_display` document, then
   * applies the choice back through `applyScheduleDisplay`. Unset until the TigerSync wiring runs.
   */
  scheduleChangeHandler?: (key: ScheduleDisplaySettingKey, value: boolean) => Promise<void>;

  /** Hears each setting a window chooses, even one that leaves the stored value as it was. */
  choiceHandler?: (key: unknown, value: unknown) => void;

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
    if (isScheduleDisplaySettingKey(key) && this.scheduleChangeHandler) {
      await this.scheduleChangeHandler(key, value as boolean);
      return this.current;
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

  /**
   * Takes synced display choices as the current settings (Mac: `StampedDocumentBox.adopt` showing
   * through `AppPreferences`). Each changed setting is saved and broadcast like a local change;
   * unchanged ones stay silent, so adopting the same document twice changes nothing.
   */
  async applyScheduleDisplay(patch: Partial<Record<ScheduleDisplaySettingKey, boolean>>): Promise<void> {
    const changed = (Object.keys(patch) as ScheduleDisplaySettingKey[]).filter((key) => patch[key] !== this.current[key]);
    if (!changed.length) return;
    let saved: StoredSettings = {};
    await this.file.update((stored) => (saved = { ...stored, ...patch }));
    const from = deviceSettingsFrom(saved);
    const previous = this.current;
    const next = { ...previous, revision: previous.revision + 1 };
    for (const key of changed) next[key] = from[key];
    this.current = next;
    this.listeners.forEach((listener) => listener(this.current));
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
    settings.choiceHandler?.(args[0], args[1]);
    return settings.set(args[0], args[1]);
  });
  settings.onChanged((current) => windows.broadcast(IPC_CHANNELS.deviceSettingsChanged, current));
}
