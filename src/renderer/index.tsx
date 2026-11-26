import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { LocalizationContext } from "./localization";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing renderer root");

void window.tigerDuck.getLocalization().then((localization) => {
  document.documentElement.lang = localization.locale;
  document.title = localization.messages.app_name;
  createRoot(root).render(
    <StrictMode>
      <LocalizationContext value={localization}>
        <App />
      </LocalizationContext>
    </StrictMode>,
  );
});
