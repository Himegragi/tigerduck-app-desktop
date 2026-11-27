import { useSyncExternalStore } from "react";
import type { DeviceSettings } from "../shared/device-settings";

let current: DeviceSettings | undefined;
let started = false;
const listeners = new Set<() => void>();

function update(settings: DeviceSettings) {
  current = settings;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (!started) {
    started = true;
    window.tigerDuck.onDeviceSettingsChanged(update);
    // A reply that arrives after a change event was read after that change, so it is never older.
    void window.tigerDuck.getDeviceSettings().then(update, () => {});
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** This computer's settings, kept current across windows. Undefined until first read. */
export function useDeviceSettings(): DeviceSettings | undefined {
  return useSyncExternalStore(subscribe, () => current);
}
