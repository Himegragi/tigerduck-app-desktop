export const developmentLocale = "zh-Hant";

export const translationKeys = [
  "action_retry",
  "app_name",
  "bulletin_body_load_failed",
  "bulletin_load_failed_title",
  "bulletin_source_link_label",
  "class_table_sign_in_required_message",
  "common_not_signed_in",
  "desktop_bulletin_org_academic_affairs",
  "desktop_bulletin_org_bilingual_office",
  "desktop_bulletin_org_computer_center",
  "desktop_bulletin_org_department",
  "desktop_bulletin_org_general_affairs",
  "desktop_bulletin_org_general_education",
  "desktop_bulletin_org_hr",
  "desktop_bulletin_org_industry_academia",
  "desktop_bulletin_org_international",
  "desktop_bulletin_org_language_center",
  "desktop_bulletin_org_library",
  "desktop_bulletin_org_other",
  "desktop_bulletin_org_pe",
  "desktop_bulletin_org_research",
  "desktop_bulletin_org_safety",
  "desktop_bulletin_org_server",
  "desktop_bulletin_org_student_affairs",
  "desktop_bulletins_detail_label",
  "desktop_bulletins_detail_loading",
  "desktop_bulletins_empty",
  "desktop_bulletins_load_more",
  "desktop_bulletins_load_more_failed",
  "desktop_bulletins_loading",
  "desktop_bulletins_no_body",
  "desktop_bulletins_no_date",
  "desktop_bulletins_no_publisher",
  "desktop_bulletins_open_source_failed",
  "desktop_bulletins_select_one",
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
