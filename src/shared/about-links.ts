/**
 * The fixed pages the About tab opens in the browser. The screen names a page by one of these ids;
 * only the main process knows, and opens, its URL.
 */
export const aboutLinks = [
  "feedback",
  "privacy-policy",
  "delete-account",
] as const;

export type AboutLink = (typeof aboutLinks)[number];

export function isAboutLink(value: unknown): value is AboutLink {
  return aboutLinks.some((link) => link === value);
}
