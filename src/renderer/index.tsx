import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Localization } from "../shared/localization.mjs";
import { App } from "./App";
import { UpdateRequiredAlert } from "./features/updates/UpdateRequiredAlert";
import { LocalizationContext } from "./localization";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing renderer root");
const renderer = createRoot(root);

function render(localization: Localization) {
  document.documentElement.lang = localization.locale;
  document.title = localization.messages.app_name;
  renderer.render(
    <StrictMode>
      <LocalizationContext value={localization}>
        <App />
        <UpdateRequiredAlert />
      </LocalizationContext>
    </StrictMode>,
  );
}

window.tigerDuck.onLocalizationChanged(render);
void window.tigerDuck.getLocalization().then(render);
