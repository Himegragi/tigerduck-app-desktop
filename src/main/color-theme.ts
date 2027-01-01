import { nativeTheme } from "electron";
import type { DeviceSettingsStore } from "./device-settings";

/**
 * Applies the color theme to every window, like the Mac app's `preferredColorScheme` on each scene.
 * Electron's theme source also colors the window frames, and "system" follows the operating system.
 */
export function followColorTheme(settings: DeviceSettingsStore) {
  nativeTheme.themeSource = settings.get().colorTheme;
  settings.onChanged(({ colorTheme }) => {
    nativeTheme.themeSource = colorTheme;
  });
}
