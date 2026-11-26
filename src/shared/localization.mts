export const developmentLocale = "zh-Hant";

export const translationKeys = [
  "app_name",
  "class_table_sign_in_required_message",
  "common_not_signed_in",
  "desktop_bulletins_empty",
  "desktop_calendar_sign_in_required_message",
  "desktop_navigation_label",
  "desktop_settings_version_load_failed",
  "desktop_settings_version_loading",
  "feature_announcements",
  "feature_calendar",
  "feature_class_table",
  "feature_settings",
  "home_assignments_sign_in_required_message",
  "home_section_upcoming_assignments",
  "settings_version",
] as const;

export type TranslationKey = (typeof translationKeys)[number];
export type Messages = Record<TranslationKey, string>;

export interface Localization {
  locale: string;
  messages: Messages;
}
