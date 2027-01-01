import { useSyncExternalStore } from "react";
import type { DeviceSettingKey, DeviceSettings, DeviceSettingsSnapshot } from "../shared/device-settings";

let current: DeviceSettingsSnapshot | undefined;
let started = false;
const listeners = new Set<() => void>();

function update(settings: DeviceSettingsSnapshot) {
  if (current && settings.revision <= current.revision) return;
  current = settings;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (!started) {
    started = true;
    window.tigerDuck.onDeviceSettingsChanged(update);
    void window.tigerDuck.getDeviceSettings().then(update, () => {});
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function setDeviceSetting<Key extends DeviceSettingKey>(key: Key, value: DeviceSettings[Key]) {
  update(await window.tigerDuck.setDeviceSetting(key, value));
}

/** This computer's settings, kept current across windows. Undefined until first read. */
export function useDeviceSettings(): DeviceSettings | undefined {
  return useSyncExternalStore(subscribe, () => current);
}
