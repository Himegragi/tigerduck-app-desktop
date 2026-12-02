import { CalendarDays, ChartNoAxesColumn, House, Landmark, Megaphone, Table2, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { TranslationKey } from "../shared/localization.mjs";
import type { SyncService } from "../shared/sync-status";
import type { SchoolPageProps } from "./components/LoginRequired";
import { AnnouncementsPage } from "./features/announcements/AnnouncementsPage";
import { CalendarPage } from "./features/calendar/CalendarPage";
import { HomePage } from "./features/home/HomePage";
import { InformationSystemPage } from "./features/information-system/InformationSystemPage";
import { ScoreHistoryPage } from "./features/scores/ScoreHistoryPage";
import { TimetablePage } from "./features/timetable/TimetablePage";

// The features the main window can show, as the Mac app's AppFeature lists them. The sidebar, the
// More page and anything that picks a feature read this list, so adding, removing or recategorising a
// feature is one entry here.

/** The More page groups features under these headings, in the Mac app's FeatureCategory order. */
export const featureCategories = [
  { id: "page", label: "more_section_pages" },
  { id: "academic", label: "feature_category_academic" },
  { id: "life", label: "feature_category_life" },
] as const satisfies readonly { id: string; label: TranslationKey }[];

type FeatureCategory = (typeof featureCategories)[number]["id"];

interface FeatureDefinition {
  /** The Mac app's AppFeature raw value, so a stored sidebar can use the same names. */
  id: string;
  label: TranslationKey;
  Icon: LucideIcon;
  category: FeatureCategory;
  Page: ComponentType<SchoolPageProps>;
  /**
   * The servers the toolbar's status dot covers on this page (Mac MacFeatureDetail), or null for a
   * page that refreshes itself and shows its own dot, as the Mac app's Announcements does.
   */
  syncServices: readonly SyncService[] | null;
}

/** Every feature the desktop app implements, in the Mac app's feature order. */
export const features = [
  { id: "home", label: "feature_home", Icon: House, category: "page", Page: HomePage, syncServices: ["moodle", "tigerSync"] },
  {
    id: "classTable", label: "feature_class_table", Icon: Table2, category: "page", Page: TimetablePage,
    syncServices: ["courseSelection", "scoreSystem", "moodle", "tigerSync"],
  },
  {
    id: "calendar", label: "feature_calendar", Icon: CalendarDays, category: "page", Page: CalendarPage,
    syncServices: ["moodle", "courseSelection", "tigerSync"],
  },
  {
    id: "gpa", label: "feature_score", Icon: ChartNoAxesColumn, category: "academic", Page: ScoreHistoryPage,
    syncServices: null,
  },
  {
    id: "announcements", label: "feature_announcements", Icon: Megaphone, category: "life", Page: AnnouncementsPage,
    syncServices: null,
  },
  {
    id: "informationSystem", label: "feature_information_system", Icon: Landmark, category: "academic",
    Page: InformationSystemPage, syncServices: null,
  },
] as const satisfies readonly FeatureDefinition[];

export type Feature = (typeof features)[number];
export type FeatureId = Feature["id"];

export function isFeatureId(id: string): id is FeatureId {
  return features.some((feature) => feature.id === id);
}

/** The features a stored sidebar pins, in its order, leaving out ids this version does not have. */
export function pinnedFeatureIds(sidebarFeatures: readonly string[]): FeatureId[] {
  return sidebarFeatures.filter(isFeatureId);
}

export function featureById(id: FeatureId): Feature {
  return features.find((feature) => feature.id === id)!;
}

/** The More page's groups: categories in order, each with its features, leaving out empty ones. */
export function featuresByCategory() {
  return featureCategories
    .map((category) => ({ category, features: features.filter((feature) => feature.category === category.id) }))
    .filter((group) => group.features.length > 0);
}
