/** The six student portal groups, in the Mac app's display order. */
export const informationSystemCategories = [
  "service-1", "service-2", "service-3", "service-4", "service-5", "service-6",
] as const;

export type InformationSystemCategory = (typeof informationSystemCategories)[number];
export type InformationSystemLanguage = "zh" | "en";

export interface InformationSystemLink {
  name: string;
  url: string;
}

export interface InformationSystemGroup {
  category: InformationSystemCategory;
  links: InformationSystemLink[];
}

export type InformationSystemResult = InformationSystemGroup[]
  | { error: "session-expired" | "unreachable" | "invalid-response" }
  | { error: "sign-in-required"; cachedGroups?: InformationSystemGroup[] };
