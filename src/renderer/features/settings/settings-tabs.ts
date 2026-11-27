import { CircleEllipsis, CircleUser, CloudSync, Info, Palette, PanelLeft, Settings, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { AboutSettings } from "./about/AboutSettings";
import { AccentColorSettings } from "./appearance/AccentColorSettings";
import { ColorThemeSettings } from "./appearance/ColorThemeSettings";
import { InterfaceSettings } from "./general/InterfaceSettings";

export interface SettingsTab {
  id: string;
  label: TranslationKey;
  Icon: LucideIcon;
  /** The tab's sections, top to bottom. Each section is one component in its own file. */
  sections: ComponentType[];
}

// The Mac app's settings tabs, in its order (MacSettingsScene.swift). A tab ticket adds
// its section component file and lists it in that tab's `sections`.
export const settingsTabs: readonly SettingsTab[] = [
  { id: "general", label: "desktop_settings_tab_general", Icon: Settings, sections: [InterfaceSettings] },
  { id: "appearance", label: "desktop_settings_tab_appearance", Icon: Palette, sections: [ColorThemeSettings, AccentColorSettings] },
  { id: "sidebar", label: "desktop_settings_tab_sidebar", Icon: PanelLeft, sections: [] },
  { id: "account", label: "settings_section_account", Icon: CircleUser, sections: [] },
  { id: "tigersync", label: "cloud_sync_title", Icon: CloudSync, sections: [] },
  { id: "other", label: "settings_section_other_settings", Icon: CircleEllipsis, sections: [] },
  { id: "about", label: "settings_section_about", Icon: Info, sections: [AboutSettings] },
];
