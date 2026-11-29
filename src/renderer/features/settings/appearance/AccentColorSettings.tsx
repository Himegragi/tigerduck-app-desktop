import { Check } from "lucide-react";
import { useId, useState, type CSSProperties } from "react";
import type { Accent } from "../../../../shared/device-settings";
import { accentPresets, isPresetAccent, whiteReadsOn } from "../../../accent";
import { useDeviceSettings } from "../../../device-settings";
import { useMessages } from "../../../localization";
import { AccentFill } from "./AccentFill";
import { AccentGradientEditor } from "./AccentGradientEditor";
import "./accent-settings.css";

// Mac's colour wheel around the custom swatch (`CustomAccentButton.wheel`).
const wheel = "conic-gradient(#FF3B30, #FF9500, #FFCC00, #34C759, #5AC8FA, #007AFF, #AF52DE, #FF2D55, #FF3B30)";

/**
 * Mac's Appearance ▸ Accent color: seven presets and a custom colour or gradient, for every window,
 * and whether the home course cards show a gradient accent.
 */
export function AccentColorSettings() {
  const messages = useMessages();
  const settings = useDeviceSettings();
  const accent = settings?.accent;
  const [saveFailed, setSaveFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  // The switch shows the student's choice while it saves, then the stored value again.
  const [savingGradientOnWidgets, setSavingGradientOnWidgets] = useState<boolean>();
  const headingId = useId();

  async function changeAccent(next: Accent) {
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting("accent", next);
    } catch {
      setSaveFailed(true);
    }
  }

  async function changeGradientOnWidgets(on: boolean) {
    setSavingGradientOnWidgets(on);
    setSaveFailed(false);
    try {
      await window.tigerDuck.setDeviceSetting("accentGradientOnWidgets", on);
    } catch {
      setSaveFailed(true);
    } finally {
      setSavingGradientOnWidgets(undefined);
    }
  }

  const customSelected = !!accent && !isPresetAccent(accent);
  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.settings_accent_color}</h2>
      <div className="accent-swatches">
        {accentPresets.map(({ name, hex }) => {
          const selected = accent?.stops.length === 1 && accent.stops[0] === hex;
          return (
            <button
              key={hex}
              type="button"
              className="accent-swatch"
              aria-label={messages[name]}
              aria-pressed={selected}
              disabled={!accent}
              style={{ "--swatch": hex } as CSSProperties}
              onClick={() => void changeAccent({ stops: [hex], style: "linear", direction: "topLeftToBottomRight" })}
            >
              {selected && <Check size={16} strokeWidth={3} aria-hidden="true" />}
            </button>
          );
        })}
        <button
          type="button"
          className="accent-swatch accent-custom"
          aria-label={messages.settings_accent_gradient_custom}
          aria-pressed={customSelected}
          disabled={!accent}
          style={{ background: wheel }}
          onClick={() => setEditing(true)}
        >
          {accent && <AccentFill accent={accent} className="accent-custom-fill" />}
          {customSelected && (
            <Check size={12} strokeWidth={3} aria-hidden="true" color={whiteReadsOn(accent.stops[0]) ? "#fff" : "#000"} />
          )}
        </button>
      </div>
      <label className="settings-row">
        {messages.settings_accent_gradient_on_widgets}
        <input
          type="checkbox"
          role="switch"
          checked={savingGradientOnWidgets ?? settings?.accentGradientOnWidgets ?? false}
          // Like Mac, the choice is kept but only takes effect while the accent is a gradient.
          disabled={!accent || accent.stops.length < 2 || savingGradientOnWidgets !== undefined}
          onChange={(event) => void changeGradientOnWidgets(event.target.checked)}
        />
      </label>
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
      {editing && accent && (
        <AccentGradientEditor
          accent={accent}
          onClose={() => setEditing(false)}
          onApply={(next) => {
            setEditing(false);
            void changeAccent(next);
          }}
        />
      )}
    </section>
  );
}
