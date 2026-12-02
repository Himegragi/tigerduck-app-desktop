import { createContext, useContext } from "react";
import type { Localization } from "../shared/localization.mjs";

// The main process sends every window the new localization when the app language changes.
export const LocalizationContext = createContext<Localization | null>(null);

export function desktopShortcut(label: string) {
  return label.replace(/⌘\s*/g, "Ctrl+");
}

export function useMessages() {
  return useLocalization().messages;
}

export function useLocalization() {
  const localization = useContext(LocalizationContext);
  if (!localization) throw new Error("Missing localization provider");
  return localization;
}
