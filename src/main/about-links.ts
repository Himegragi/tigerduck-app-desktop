import type { AboutLink } from "../shared/about-links";

// Keep desktop feedback and source together when the repository moves to the organization.
const desktopRepository = "https://github.com/Himegragi/tigerduck-app-desktop";

export const aboutLinkUrls: Readonly<Record<AboutLink, string>> = {
  "feedback": `${desktopRepository}/issues`,
  "privacy-policy": "https://tigerduck.app/privacy-policy",
  "delete-account": "https://tigerduck.app/delete-account",
  "learn-more-tigersync": "https://tigerduck.app/tigersync",
  "source-organization": "https://github.com/tigerduck-app",
  "source-desktop": desktopRepository,
  "source-apple": "https://github.com/tigerduck-app/tigerduck-app",
  "source-android": "https://github.com/tigerduck-app/tigerduck-app-android",
  "source-translation": "https://github.com/tigerduck-app/app-translation",
  "source-name-abbr": "https://github.com/tigerduck-app/name-abbr",
  "source-web": "https://github.com/tigerduck-app/tigerduck-web",
};
