// Settings that belong to this computer, not to the signed-in student: they survive sign-out,
// like the Mac app's UserDefaults. To add one, add its field, default and validator below.

export const colorThemes = ["system", "light", "dark"] as const;
export type ColorTheme = (typeof colorThemes)[number];

export const accentStyles = ["linear", "radial", "angular", "mesh"] as const;
export type AccentStyle = (typeof accentStyles)[number];

/** The screen's own sides, which no layout direction mirrors, in 45-degree steps clockwise. */
export const accentDirections = [
  "leftToRight",
  "topLeftToBottomRight",
  "topToBottom",
  "topRightToBottomLeft",
  "rightToLeft",
  "bottomRightToTopLeft",
  "bottomToTop",
  "bottomLeftToTopRight",
] as const;
export type AccentDirection = (typeof accentDirections)[number];

/** An accent colour, or a gradient when it has more than one stop. Mac: `AccentGradient`. */
export interface Accent {
  /** One to five colours as `#RRGGBB`. */
  stops: string[];
  style: AccentStyle;
  direction: AccentDirection;
}

export const accentStopLimit = 5;

export interface DeviceSettings {
  /** The app's appearance in every window. Mac: `appAppearance`. */
  colorTheme: ColorTheme;
  /** Home assignment due times as full date and time instead of a countdown. Mac: `showAbsoluteAssignmentTime`. */
  showAbsoluteAssignmentTime: boolean;
  /** The accent of every window. Mac: `accentColorHex` with `accentGradient`. */
  accent: Accent;
}

export type DeviceSettingKey = keyof DeviceSettings;

export const defaultDeviceSettings: DeviceSettings = {
  colorTheme: "system",
  showAbsoluteAssignmentTime: false,
  accent: { stops: ["#007AFF"], style: "linear", direction: "topLeftToBottomRight" },
};

function isAccent(value: unknown): value is Accent {
  if (typeof value !== "object" || value === null) return false;
  const { stops, style, direction } = value as Record<string, unknown>;
  return Array.isArray(stops)
    && stops.length >= 1
    && stops.length <= accentStopLimit
    && stops.every((stop) => typeof stop === "string" && /^#[0-9A-F]{6}$/.test(stop))
    && accentStyles.includes(style as AccentStyle)
    && accentDirections.includes(direction as AccentDirection);
}

export const deviceSettingValidators: { [Key in DeviceSettingKey]: (value: unknown) => value is DeviceSettings[Key] } = {
  colorTheme: (value): value is ColorTheme => colorThemes.includes(value as ColorTheme),
  showAbsoluteAssignmentTime: (value): value is boolean => typeof value === "boolean",
  accent: isAccent,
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
