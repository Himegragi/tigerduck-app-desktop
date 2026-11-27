// Settings that belong to this computer, not to the signed-in student: they survive sign-out,
// like the Mac app's UserDefaults. To add one, add its field, default and validator below.

export const colorThemes = ["system", "light", "dark"] as const;
export type ColorTheme = (typeof colorThemes)[number];

export interface DeviceSettings {
  /** The app's appearance in every window. Mac: `appAppearance`. */
  colorTheme: ColorTheme;
  /** Home assignment due times as full date and time instead of a countdown. Mac: `showAbsoluteAssignmentTime`. */
  showAbsoluteAssignmentTime: boolean;
}

export type DeviceSettingKey = keyof DeviceSettings;

export const defaultDeviceSettings: DeviceSettings = {
  colorTheme: "system",
  showAbsoluteAssignmentTime: false,
};

export const deviceSettingValidators: { [Key in DeviceSettingKey]: (value: unknown) => value is DeviceSettings[Key] } = {
  colorTheme: (value): value is ColorTheme => colorThemes.includes(value as ColorTheme),
  showAbsoluteAssignmentTime: (value): value is boolean => typeof value === "boolean",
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
