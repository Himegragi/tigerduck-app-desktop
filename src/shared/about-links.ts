/**
 * The fixed pages the settings window's About and TigerSync tabs open in the browser. The screen
 * names a page by one of these ids; only the main process knows, and opens, its URL.
 */
export const aboutLinks = [
  "feedback",
  "privacy-policy",
  "delete-account",
  "learn-more-tigersync",
  "source-organization",
  "source-desktop",
  "source-apple",
  "source-android",
  "source-translation",
  "source-name-abbr",
  "source-web",
] as const;

export type AboutLink = (typeof aboutLinks)[number];

export function isAboutLink(value: unknown): value is AboutLink {
  return aboutLinks.some((link) => link === value);
}
