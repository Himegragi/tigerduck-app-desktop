import { useLayoutEffect } from "react";
import type { Accent, AccentDirection } from "../shared/device-settings";
import type { TranslationKey } from "../shared/localization.mjs";
import { useDeviceSettings } from "./device-settings";

/** Mac's preset accents, in its order (`AppPreferences.themeColors`). */
export const accentPresets = [
  { name: "color_name_blue", hex: "#007AFF" },
  { name: "color_name_purple", hex: "#AF52DE" },
  { name: "color_name_pink", hex: "#FF2D55" },
  { name: "color_name_red", hex: "#FF3B30" },
  { name: "color_name_orange", hex: "#FF9500" },
  { name: "color_name_green", hex: "#34C759" },
  { name: "color_name_cyan", hex: "#5AC8FA" },
] as const satisfies readonly { name: TranslationKey; hex: string }[];

export function isPresetAccent(accent: Accent) {
  return accent.stops.length === 1 && accentPresets.some(({ hex }) => hex === accent.stops[0]);
}

type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function hex(color: Rgb) {
  return `#${color.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function mix(color: Rgb, target: Rgb, share: number): Rgb {
  return color.map((channel, index) => Math.round(channel + (target[index] - channel) * share)) as Rgb;
}

function luminance(color: Rgb) {
  const [red, green, blue] = color.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: Rgb, second: Rgb) {
  const [a, b] = [luminance(first), luminance(second)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Mac keeps an accent at a contrast of 3 or more against the cards it is drawn on, moving it in
// 1 % steps toward black in light mode and toward white in dark mode (`AccentContrast`). Here the
// backgrounds are the desktop's own: window, sidebar, hovered and selected items.
const minimumContrast = 3;
const white: Rgb = [255, 255, 255];
const black: Rgb = [0, 0, 0];
const schemes = {
  light: { surface: rgb("#FFFFFF"), backgrounds: ["#FFFFFF", "#F4F5F7", "#E9EDF3"].map(rgb), selectedShare: 0.14, toward: black },
  dark: { surface: rgb("#1B2028"), backgrounds: ["#1B2028", "#232A34", "#2E3846"].map(rgb), selectedShare: 0.2, toward: white },
};
export type Scheme = keyof typeof schemes;

/** The tint behind selected items, made from the accent's first colour. */
function selected(first: string, scheme: Scheme) {
  const { surface, selectedShare } = schemes[scheme];
  return mix(surface, rgb(first), selectedShare);
}

function readable(stop: string, first: string, scheme: Scheme) {
  const { backgrounds, toward } = schemes[scheme];
  const behind = [...backgrounds, selected(first, scheme)];
  const reads = (color: Rgb) => behind.every((background) => contrast(color, background) >= minimumContrast);
  const color = rgb(stop);
  if (reads(color)) return hex(color);
  for (let step = 1; step <= 100; step += 1) {
    const mixed = mix(color, toward, step / 100);
    if (reads(mixed)) return hex(mixed);
  }
  return hex(toward);
}

/** One accent colour as shown: readable in light and in dark mode. */
function shown(stop: string, first: string) {
  return `light-dark(${readable(stop, first, "light")}, ${readable(stop, first, "dark")})`;
}

const linearDirections: Record<AccentDirection, string> = {
  leftToRight: "to right",
  topLeftToBottomRight: "to right bottom",
  topToBottom: "to bottom",
  topRightToBottomLeft: "to left bottom",
  rightToLeft: "to left",
  bottomRightToTopLeft: "to left top",
  bottomToTop: "to top",
  bottomLeftToTopRight: "to right top",
};

/**
 * The accent as a CSS fill. A mesh has no CSS form; like Mac's tint (`tintStyle`) it fills as a
 * linear gradient from the top left, and `AccentFill` paints the mesh itself where one is shown.
 */
export function accentFill(accent: Accent) {
  const first = accent.stops[0];
  const colors = accent.stops.map((stop) => shown(stop, first));
  if (colors.length === 1) return colors[0];
  switch (accent.style) {
    case "linear":
      return `linear-gradient(${linearDirections[accent.direction]}, ${colors.join(", ")})`;
    case "radial":
      return `radial-gradient(closest-side, ${colors.join(", ")})`;
    case "angular":
      return `conic-gradient(${[...colors, colors[0]].join(", ")})`;
    case "mesh":
      return `linear-gradient(to right bottom, ${colors.join(", ")})`;
  }
}

/** Whether white marks, such as a checkmark, read on this colour. Mac: `AccentContrast.whiteReads`. */
export function whiteReadsOn(color: string) {
  return contrast(white, rgb(color)) >= minimumContrast;
}

/** The colours of a 3 by 3 mesh, row by row from the top left. Mac: `AccentGradient.meshColors`. */
export function meshColors(accent: Accent, scheme: Scheme): string[] {
  const spots = meshSpots[accent.stops.length - 1];
  const stops = accent.stops.map((stop) => rgb(readable(stop, accent.stops[0], scheme)));
  return Array.from({ length: 9 }, (_, index) => {
    const point = { x: (index % 3) / 2, y: Math.floor(index / 3) / 2 };
    const distances = spots.map(([x, y]) => (x - point.x) ** 2 + (y - point.y) ** 2);
    const spot = distances.indexOf(0);
    if (spot >= 0) return hex(stops[spot]);
    const weights = distances.map((distance) => 1 / distance);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return hex([0, 1, 2].map((channel) =>
      Math.round(stops.reduce((sum, stop, stopIndex) => sum + stop[channel] * weights[stopIndex], 0) / total)) as Rgb);
  });
}

const meshSpots: [number, number][][] = [
  [[0.5, 0.5]],
  [[0, 0], [1, 1]],
  [[0, 0], [1, 0], [0.5, 1]],
  [[0, 0], [1, 0], [1, 1], [0, 1]],
  [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]],
];

/** CSS custom properties that carry an accent: the colour, its fill and the selection tint. */
export function accentProperties(accent: Accent): Record<string, string> {
  const first = accent.stops[0];
  return {
    "--accent": shown(first, first),
    "--accent-fill": accentFill(accent),
    "--selected": `light-dark(${hex(selected(first, "light"))}, ${hex(selected(first, "dark"))})`,
  };
}

/** Applies this computer's accent to the window, like Mac's `.tint` on each scene. */
export function AppAccent() {
  const accent = useDeviceSettings()?.accent;
  useLayoutEffect(() => {
    if (!accent) return;
    const { style } = document.documentElement;
    for (const [name, value] of Object.entries(accentProperties(accent))) style.setProperty(name, value);
  }, [accent]);
  return null;
}
