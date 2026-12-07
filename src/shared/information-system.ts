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

export interface InformationSystemSnapshot {
  groups: InformationSystemGroup[];
  fetchedAt: string;
}

export interface CachedInformationSystem {
  snapshot?: InformationSystemSnapshot;
  fresh: boolean;
  error?: "invalid-response";
}

export type InformationSystemResult = InformationSystemSnapshot
  | { error: "unreachable" | "invalid-response" | "not-signed-in" }
  /** The saved password was refused, with the school's reason, or the app is waiting to post it again. */
  | { error: "sign-in-failed"; reason?: string }
  | { error: "sign-in-required"; cachedGroups?: InformationSystemGroup[] };

/** Mac PortalLink.opens checks the graduates' leaving form on the final URL. */
export function informationSystemLinkOpens(url: URL): boolean {
  if (url.hostname !== "stuinfosys.ntust.edu.tw") return true;
  const firstComponent = url.pathname.match(/^\/+([^/]+)/)?.[1] ?? "";
  try {
    return decodeURIComponent(firstComponent).toLowerCase() !== "sagraduatesserv";
  } catch {
    return true;
  }
}
