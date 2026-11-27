// Settings that belong to this computer, not to the signed-in student: they survive sign-out,
// like the Mac app's UserDefaults. To add one, add its field, default and validator below.

export const colorThemes = ["system", "light", "dark"] as const;
export type ColorTheme = (typeof colorThemes)[number];

export interface DeviceSettings {
  /** The app's appearance in every window. Mac: `appAppearance`. */
  colorTheme: ColorTheme;
  /**
   * The sidebar's pinned features in order, as feature ids. Mac: `macConfiguredTabs`, which stores
   * the same raw values. Ids this version does not have are kept, so another version's are not lost.
   */
  sidebarFeatures: string[];
}

export type DeviceSettingKey = keyof DeviceSettings;

/** The Mac app's default sidebar without Scores, which the desktop app does not have yet. */
export const defaultSidebarFeatures: readonly string[] = ["home", "classTable", "calendar", "announcements"];

export const defaultDeviceSettings: DeviceSettings = {
  colorTheme: "system",
  sidebarFeatures: [...defaultSidebarFeatures],
};

export const deviceSettingValidators: { [Key in DeviceSettingKey]: (value: unknown) => value is DeviceSettings[Key] } = {
  colorTheme: (value): value is ColorTheme => colorThemes.includes(value as ColorTheme),
  sidebarFeatures: (value): value is string[] =>
    Array.isArray(value) && value.every((id) => typeof id === "string") && new Set(value).size === value.length,
};

export function isDeviceSettingKey(key: unknown): key is DeviceSettingKey {
  return typeof key === "string" && Object.hasOwn(defaultDeviceSettings, key);
}

/** Reads each setting from stored JSON, falling back to its default when missing or invalid. */
export function deviceSettingsFrom(stored: Record<string, unknown>): DeviceSettings {
  const settings: Record<string, unknown> = { ...defaultDeviceSettings };
  for (const key of Object.keys(defaultDeviceSettings) as DeviceSettingKey[]) {
    if (deviceSettingValidators[key](stored[key])) settings[key] = stored[key];
  }
  return settings as unknown as DeviceSettings;
}

/**
 * The settings a launch starts with. Like the Mac app, a sidebar left with nothing pinned comes back
 * with the defaults on the next launch; within a launch it stays empty.
 */
export function deviceSettingsAtLaunch(stored: Record<string, unknown>): DeviceSettings {
  const settings = deviceSettingsFrom(stored);
  return settings.sidebarFeatures.length > 0 ? settings : { ...settings, sidebarFeatures: [...defaultSidebarFeatures] };
}
