import type { AboutLink } from "../shared/about-links";

// The Apple app's AppURLs and SourceRepository URLs, which its Mac About and TigerSync tabs open.
export const aboutLinkUrls: Readonly<Record<AboutLink, string>> = {
  "feedback": "https://github.com/tigerduck-app/tigerduck-app/issues",
  "privacy-policy": "https://tigerduck.app/privacy-policy",
  "delete-account": "https://tigerduck.app/delete-account",
  "learn-more-tigersync": "https://tigerduck.app/tigersync",
  "source-organization": "https://github.com/tigerduck-app",
  "source-apple": "https://github.com/tigerduck-app/tigerduck-app",
  "source-android": "https://github.com/tigerduck-app/tigerduck-app-android",
  "source-translation": "https://github.com/tigerduck-app/app-translation",
  "source-name-abbr": "https://github.com/tigerduck-app/name-abbr",
  "source-web": "https://github.com/tigerduck-app/tigerduck-web",
};
