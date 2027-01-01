import { useId, useState } from "react";
import { colorThemes, type ColorTheme } from "../../../../shared/device-settings";
import { setDeviceSetting, useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";

const optionLabels = {
  system: "settings_theme_system",
  light: "settings_theme_light",
  dark: "settings_theme_dark",
} as const satisfies Record<ColorTheme, string>;

/** Mac's Appearance ▸ Color theme picker. The choice applies to every window on this computer. */
export function ColorThemeSettings() {
  const messages = useMessages();
  const settings = useDeviceSettings();
  const [saveFailed, setSaveFailed] = useState(false);
  const pickerId = useId();

  async function changeColorTheme(colorTheme: ColorTheme) {
    setSaveFailed(false);
    try {
      await setDeviceSetting("colorTheme", colorTheme);
    } catch {
      setSaveFailed(true);
    }
  }

  return (
    <section className="settings-section">
      <div className="settings-row">
        <label htmlFor={pickerId}>{messages.settings_color_theme}</label>
        <select
          id={pickerId}
          value={settings?.colorTheme ?? ""}
          disabled={!settings}
          onChange={(event) => void changeColorTheme(event.target.value as ColorTheme)}
        >
          {!settings && <option value="" />}
          {colorThemes.map((theme) => <option key={theme} value={theme}>{messages[optionLabels[theme]]}</option>)}
        </select>
      </div>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </section>
  );
}
