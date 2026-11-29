// Every desktop window loads one of these pages. They all serve the same renderer bundle,
// which picks the window's root from the page it was loaded as.
export const desktopPages = { main: "index.html", settings: "settings.html", licenses: "licenses.html" } as const;
export type DesktopPage = keyof typeof desktopPages;

export function desktopPageAt(pathname: string): DesktopPage {
  const file = pathname.replace(/^\//, "");
  const page = (Object.keys(desktopPages) as DesktopPage[]).find((key) => desktopPages[key] === file);
  if (!page) throw new Error(`Unknown desktop page ${pathname}`);
  return page;
}
