import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { desktopPageAt } from "../shared/desktop-pages";
import type { Localization } from "../shared/localization.mjs";
import { AppAccent } from "./accent";
import { LicensesWindow } from "./features/licenses/LicensesWindow";
import { SettingsWindow } from "./features/settings/SettingsWindow";
import { LocalizationContext } from "./localization";
import { MainWindow } from "./MainWindow";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing renderer root");
const renderer = createRoot(root);
const Window = { main: MainWindow, settings: SettingsWindow, licenses: LicensesWindow }[desktopPageAt(location.pathname)];

function render(localization: Localization) {
  document.documentElement.lang = localization.locale;
  renderer.render(
    <StrictMode>
      <LocalizationContext value={localization}>
        <AppAccent />
        <Window />
      </LocalizationContext>
    </StrictMode>,
  );
}

window.tigerDuck.onLocalizationChanged(render);
void window.tigerDuck.getLocalization().then(render);
