// Settings that belong to this computer, not to the signed-in student: they survive sign-out,
// like the Mac app's UserDefaults. To add one, add its field, default and validator below.

export const colorThemes = ["system", "light", "dark"] as const;
export type ColorTheme = (typeof colorThemes)[number];

export const classroomDisplayModes = ["original", "pinyin", "translated"] as const;
export type ClassroomDisplayMode = (typeof classroomDisplayModes)[number];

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
  useEnglishCourseAbbreviation: boolean;
  useEnglishClassroomAbbreviation: boolean;
  classroomMandarinDisplay: ClassroomDisplayMode;
  /** Home assignment due times as full date and time instead of a countdown. Mac: `showAbsoluteAssignmentTime`. */
  showAbsoluteAssignmentTime: boolean;
  showClassroomInClassTable: boolean;
  outlineRequiredCourses: boolean;
  alwaysShowAllPeriods: boolean;
  /** The accent of every window. Mac: `accentColorHex` with `accentGradient`. */
  accent: Accent;
  /**
   * Whether the home course cards show a gradient accent. Mac: `accentGradientOnWidgets`, which
   * there colours the iOS home screen widgets that these cards mirror.
   */
  accentGradientOnWidgets: boolean;
  /**
   * The sidebar's pinned features in order, as feature ids. Mac: `macConfiguredTabs`, which stores
   * the same raw values. Ids this version does not have are kept, so another version's are not lost.
   */
  sidebarFeatures: string[];
  /**
   * Where the sign-in screen's Enable TigerSync switch starts, and what that switch last chose. On
   * from a fresh install; every sign-out turns it off. Mac: `cloudSyncEnabled`. Once signed in, the
   * student's own TigerSync switches are kept with their account's data instead.
   */
  cloudSyncEnabled: boolean;
}

/** Main-process commit order for snapshots delivered by IPC replies and broadcasts. */
export interface DeviceSettingsSnapshot extends DeviceSettings {
  revision: number;
}

export type DeviceSettingKey = keyof DeviceSettings;

/**
 * The class-table display choices the Mac app syncs per student in its `schedule_display`
 * document (Mac: `ScheduleDisplayDocument.Flag`). The document also carries `pin_today` and
 * `card_text_scale`, which only other platforms show; desktop keeps those entries untouched
 * (Mac: `SettingsDocument.merging`) and shows no control for them.
 */
export const scheduleDisplaySettingKeys = [
  "showClassroomInClassTable",
  "outlineRequiredCourses",
  "alwaysShowAllPeriods",
] as const;
export type ScheduleDisplaySettingKey = (typeof scheduleDisplaySettingKeys)[number];

/** Each synced device setting's key in the `schedule_display` document. Mac: `Flag.rawValue`. */
export const scheduleDisplayWireKeys: Record<ScheduleDisplaySettingKey, string> = {
  showClassroomInClassTable: "room",
  outlineRequiredCourses: "outline_required",
  alwaysShowAllPeriods: "periods_abc",
};

export function isScheduleDisplaySettingKey(key: unknown): key is ScheduleDisplaySettingKey {
  return typeof key === "string" && (scheduleDisplaySettingKeys as readonly string[]).includes(key);
}

/** The Mac app's default sidebar order. */
export const defaultSidebarFeatures: readonly string[] = ["home", "classTable", "calendar", "gpa", "announcements"];

export const defaultDeviceSettings: DeviceSettings = {
  colorTheme: "system",
  useEnglishCourseAbbreviation: true,
  useEnglishClassroomAbbreviation: true,
  classroomMandarinDisplay: "original",
  showAbsoluteAssignmentTime: false,
  showClassroomInClassTable: true,
  outlineRequiredCourses: false,
  alwaysShowAllPeriods: false,
  accent: { stops: ["#007AFF"], style: "linear", direction: "topLeftToBottomRight" },
  accentGradientOnWidgets: false,
  sidebarFeatures: [...defaultSidebarFeatures],
  cloudSyncEnabled: true,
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
  showClassroomInClassTable: (value): value is boolean => typeof value === "boolean",
  outlineRequiredCourses: (value): value is boolean => typeof value === "boolean",
  alwaysShowAllPeriods: (value): value is boolean => typeof value === "boolean",
  accent: isAccent,
  useEnglishCourseAbbreviation: (value): value is boolean => typeof value === "boolean",
  useEnglishClassroomAbbreviation: (value): value is boolean => typeof value === "boolean",
  classroomMandarinDisplay: (value): value is ClassroomDisplayMode => classroomDisplayModes.includes(value as ClassroomDisplayMode),
  accentGradientOnWidgets: (value): value is boolean => typeof value === "boolean",
  sidebarFeatures: (value): value is string[] =>
    Array.isArray(value) && value.every((id) => typeof id === "string") && new Set(value).size === value.length,
  cloudSyncEnabled: (value): value is boolean => typeof value === "boolean",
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
