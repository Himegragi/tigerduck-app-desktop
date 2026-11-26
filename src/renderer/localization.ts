import { createContext, useContext } from "react";
import type { Localization } from "../shared/localization.mjs";

export const LocalizationContext = createContext<Localization | null>(null);

export function useMessages() {
  const localization = useContext(LocalizationContext);
  if (!localization) throw new Error("Missing localization provider");
  return localization.messages;
}
