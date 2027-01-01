import { ArrowRight, ChartColumn, GripVertical, House, CircleMinus, CirclePlus, SquarePen } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  accentDirections,
  accentStopLimit,
  accentStyles,
  type Accent,
  type AccentDirection,
  type AccentStyle,
} from "../../../../shared/device-settings";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { accentPresets, accentProperties } from "../../../accent";
import { useLocalization } from "../../../localization";
import { AccentFill } from "./AccentFill";

const styleLabels = {
  linear: "settings_accent_gradient_style_linear",
  radial: "settings_accent_gradient_style_radial",
  angular: "settings_accent_gradient_style_angular",
  mesh: "settings_accent_gradient_style_mesh",
} as const satisfies Record<AccentStyle, TranslationKey>;

const directionLabels = {
  leftToRight: "settings_accent_gradient_direction_left_to_right",
  topLeftToBottomRight: "settings_accent_gradient_direction_top_left_to_bottom_right",
  topToBottom: "settings_accent_gradient_direction_top_to_bottom",
  topRightToBottomLeft: "settings_accent_gradient_direction_top_right_to_bottom_left",
  rightToLeft: "settings_accent_gradient_direction_right_to_left",
  bottomRightToTopLeft: "settings_accent_gradient_direction_bottom_right_to_top_left",
  bottomToTop: "settings_accent_gradient_direction_bottom_to_top",
  bottomLeftToTopRight: "settings_accent_gradient_direction_bottom_left_to_top_right",
} as const satisfies Record<AccentDirection, TranslationKey>;

interface AccentGradientEditorProps {
  accent: Accent;
  onApply: (accent: Accent) => void;
  onClose: () => void;
}

/** Mac's custom gradient sheet: one to five colours, with a style and, for linear, a direction. */
export function AccentGradientEditor({ accent, onApply, onClose }: AccentGradientEditorProps) {
  const { locale, messages } = useLocalization();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(accent);
  const [announcement, setAnnouncement] = useState("");
  const [dragged, setDragged] = useState<number>();
  const titleId = useId();
  const isGradient = draft.stops.length > 1;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function changeStops(stops: string[]) {
    setDraft((current) => ({ ...current, stops }));
    if (stops.length !== draft.stops.length) {
      const count = new Intl.NumberFormat(locale).format(stops.length);
      setAnnouncement(messages.a11y_accent_gradient_stop_count.replace("%1$lld", () => count));
    }
  }

  function addStop() {
    const unused = accentPresets.find(({ hex }) => !draft.stops.includes(hex))?.hex;
    changeStops([...draft.stops, unused ?? draft.stops[draft.stops.length - 1]]);
  }

  function moveStop(from: number, to: number) {
    const stops = [...draft.stops];
    stops.splice(to, 0, ...stops.splice(from, 1));
    changeStops(stops);
  }

  const stopName = (index: number) =>
    messages.a11y_accent_gradient_stop.replace("%1$lld", () => new Intl.NumberFormat(locale).format(index + 1));

  return (
    <dialog ref={dialog} className="accent-editor" aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}>
      <h2 id={titleId}>{messages.settings_accent_gradient_custom}</h2>
      <div className="accent-preview" aria-hidden="true" style={accentProperties(draft) as CSSProperties}>
        <AccentFill accent={draft} className="accent-preview-fill" />
        <div className="accent-preview-samples">
          <ChartColumn size={28} className="accent-preview-tinted" />
          <span className="accent-preview-button"><SquarePen size={20} /></span>
          <span className="accent-preview-capsule"><House size={20} /></span>
          <span className="accent-preview-switch" />
        </div>
      </div>

      {isGradient && (
        <div className="accent-choices">
          {accentStyles.map((style) => (
            <button key={style} type="button" className="accent-choice accent-style-choice"
              aria-label={messages[styleLabels[style]]} aria-pressed={draft.style === style}
              onClick={() => setDraft((current) => ({ ...current, style }))}>
              <AccentFill accent={{ ...draft, style }} className="accent-choice-fill" />
            </button>
          ))}
        </div>
      )}
      {isGradient && draft.style === "linear" && (
        <div className="accent-choices">
          {accentDirections.map((direction, index) => (
            <button key={direction} type="button" className="accent-choice accent-direction-choice"
              aria-label={messages[directionLabels[direction]]} aria-pressed={draft.direction === direction}
              onClick={() => setDraft((current) => ({ ...current, direction }))}>
              <AccentFill accent={{ ...draft, direction }} className="accent-choice-fill" />
              <ArrowRight size={14} strokeWidth={3} aria-hidden="true" style={{ rotate: `${index * 45}deg` }} />
            </button>
          ))}
        </div>
      )}

      <ol className="accent-stops">
        {draft.stops.map((stop, index) => (
          <li key={index} draggable={isGradient} data-dragged={dragged === index || undefined}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              setDragged(index);
            }}
            onDragOver={(event) => {
              if (dragged !== undefined) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragged !== undefined && dragged !== index) moveStop(dragged, index);
              setDragged(undefined);
            }}
            onDragEnd={() => setDragged(undefined)}>
            {isGradient && <GripVertical size={16} className="accent-stop-handle" aria-hidden="true" />}
            {isGradient && (
              <button type="button" className="accent-stop-remove"
                aria-label={[messages.action_remove, stopName(index)].join(", ")}
                onClick={() => changeStops(draft.stops.filter((_, stopIndex) => stopIndex !== index))}>
                <CircleMinus size={20} aria-hidden="true" />
              </button>
            )}
            <input type="color" aria-label={stopName(index)} value={stop.toLowerCase()}
              onChange={(event) => changeStops(draft.stops.with(index, event.target.value.toUpperCase()))} />
            <span className="accent-stop-hex" aria-hidden="true">{stop}</span>
          </li>
        ))}
      </ol>
      {draft.stops.length < accentStopLimit && (
        <button type="button" className="accent-stop-add" onClick={addStop}>
          <CirclePlus size={20} aria-hidden="true" />
          {messages.action_add}
        </button>
      )}
      <p className="visually-hidden" role="status">{announcement}</p>

      <div className="accent-editor-actions">
        <button type="button" onClick={onClose}>{messages.action_cancel}</button>
        <button type="button" className="primary" onClick={() => onApply(draft)}>{messages.color_picker_apply}</button>
      </div>
    </dialog>
  );
}
