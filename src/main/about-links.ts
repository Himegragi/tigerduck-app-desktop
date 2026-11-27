import type { AboutLink } from "../shared/about-links";

// The Apple app's AppURLs, which its Mac About tab opens.
export const aboutLinkUrls: Readonly<Record<AboutLink, string>> = {
  "feedback": "https://github.com/tigerduck-app/tigerduck-app/issues",
  "privacy-policy": "https://tigerduck.app/privacy-policy",
  "delete-account": "https://tigerduck.app/delete-account",
};
