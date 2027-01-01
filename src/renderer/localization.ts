import { createContext, useContext } from "react";
import type { Localization } from "../shared/localization.mjs";

// The main process sends every window the new localization when the app language changes.
export const LocalizationContext = createContext<Localization | null>(null);

export function desktopShortcut(label: string) {
  return label.replace(/⌘\s*/g, "Ctrl+");
}

/** Fills Apple format strings with positional arguments or sequential %@ placeholders. */
export function formatMessage(template: string, ...values: string[]) {
  let next = 0;
  return template.replace(/%(?:(\d)\$([sd@])|@)/g, (match, position?: string, specifier?: string) => {
    if (!position) return values[next++] ?? "";
    return values[Number(position) - 1] ?? (specifier === "@" ? "" : match);
  });
}

export function useMessages() {
  return useLocalization().messages;
}

export function useLocalization() {
  const localization = useContext(LocalizationContext);
  if (!localization) throw new Error("Missing localization provider");
  return localization;
}
