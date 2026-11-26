import { createContext, useContext } from "react";
import type { Localization } from "../shared/localization.mjs";

export const LocalizationContext = createContext<(Localization & {
  onLanguageChanged: (localization: Localization) => void;
}) | null>(null);

export function useMessages() {
  return useLocalization().messages;
}

export function useLocalization() {
  const localization = useContext(LocalizationContext);
  if (!localization) throw new Error("Missing localization provider");
  return localization;
}
