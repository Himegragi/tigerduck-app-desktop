const browserProtocols = new Set(["http:", "https:", "mailto:"]);
const maxLinkLength = 8192;

/** Returns the absolute URL a bulletin body link may hand to the system browser. */
export function bulletinLinkUrl(href: unknown): string | undefined {
  if (typeof href !== "string" || href.length > maxLinkLength || !URL.canParse(href)) return undefined;
  const url = new URL(href);
  return browserProtocols.has(url.protocol) ? url.href : undefined;
}
