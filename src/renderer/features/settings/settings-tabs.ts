import { CircleEllipsis, CircleUser, CloudSync, Info, Palette, PanelLeft, Settings, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { AboutSettings } from "./about/AboutSettings";
import { SchoolAccountSettings } from "./account/SchoolAccountSettings";
import { ReassignCourseColors } from "./appearance/ReassignCourseColors";
import { AccentColorSettings } from "./appearance/AccentColorSettings";
import { ColorThemeSettings } from "./appearance/ColorThemeSettings";
import { CourseAbbreviationSettings } from "./general/CourseAbbreviationSettings";
import { HomeDisplaySettings } from "./general/HomeDisplaySettings";
import { InterfaceSettings } from "./general/InterfaceSettings";
import { TimetableDisplaySettings } from "./general/TimetableDisplaySettings";
import { MoodleCacheSettings } from "./other/MoodleCacheSettings";
import { ApiEndpointSettings } from "./other/ApiEndpointSettings";
import { SidebarSettings } from "./sidebar/SidebarSettings";
import { TigerSyncSettings } from "./tigersync/TigerSyncSettings";

/** What the settings window gives every section. */
export interface SettingsSectionProps {
  /** The signed-in student ID: `undefined` until known, `null` when signed out. */
  studentId: string | null | undefined;
  /** Shows the school sign-in screen over the settings window, like the Mac app's sign-in sheet. */
  onLogin: () => void;
}

export interface SettingsTab {
  id: string;
  label: TranslationKey;
  Icon: LucideIcon;
  /** The tab's sections, top to bottom. Each section is one component in its own file. */
  sections: ComponentType<SettingsSectionProps>[];
}

// The Mac app's settings tabs, in its order (MacSettingsScene.swift). A tab ticket adds
// its section component file and lists it in that tab's `sections`.
export const settingsTabs: readonly SettingsTab[] = [
  { id: "general", label: "desktop_settings_tab_general", Icon: Settings, sections: [InterfaceSettings, HomeDisplaySettings, TimetableDisplaySettings, CourseAbbreviationSettings] },
  { id: "appearance", label: "desktop_settings_tab_appearance", Icon: Palette, sections: [ColorThemeSettings, AccentColorSettings, ReassignCourseColors] },
  { id: "sidebar", label: "desktop_settings_tab_sidebar", Icon: PanelLeft, sections: [SidebarSettings] },
  { id: "account", label: "settings_section_account", Icon: CircleUser, sections: [SchoolAccountSettings] },
  { id: "tigersync", label: "cloud_sync_title", Icon: CloudSync, sections: [TigerSyncSettings] },
  { id: "other", label: "settings_section_other_settings", Icon: CircleEllipsis, sections: [MoodleCacheSettings, ApiEndpointSettings] },
  { id: "about", label: "settings_section_about", Icon: Info, sections: [AboutSettings] },
];
