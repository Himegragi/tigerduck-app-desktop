import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Accent } from "../../../../shared/device-settings";
import { accentFill, meshColors } from "../../../accent";

const darkQuery = "(prefers-color-scheme: dark)";

function subscribeToScheme(listener: () => void) {
  const query = matchMedia(darkQuery);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function useDarkScheme() {
  return useSyncExternalStore(subscribeToScheme, () => matchMedia(darkQuery).matches);
}

const meshSize = 48;

function channels(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Paints a 3 by 3 colour mesh, blending smoothly between its points, like Mac's `MeshGradient`. */
function MeshFill({ accent, className }: { accent: Accent; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = useDarkScheme();
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const grid = meshColors(accent, dark ? "dark" : "light").map(channels);
    const image = context.createImageData(meshSize, meshSize);
    for (let y = 0; y < meshSize; y += 1) {
      for (let x = 0; x < meshSize; x += 1) {
        const [u, v] = [(x / (meshSize - 1)) * 2, (y / (meshSize - 1)) * 2];
        const [column, row] = [Math.min(Math.floor(u), 1), Math.min(Math.floor(v), 1)];
        const [s, t] = [smooth(u - column), smooth(v - row)];
        const corner = (dx: number, dy: number) => grid[(row + dy) * 3 + column + dx];
        for (let channel = 0; channel < 3; channel += 1) {
          const top = corner(0, 0)[channel] * (1 - s) + corner(1, 0)[channel] * s;
          const bottom = corner(0, 1)[channel] * (1 - s) + corner(1, 1)[channel] * s;
          image.data[(y * meshSize + x) * 4 + channel] = Math.round(top * (1 - t) + bottom * t);
        }
        image.data[(y * meshSize + x) * 4 + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }, [accent, dark]);
  return <canvas ref={canvas} className={className} width={meshSize} height={meshSize} aria-hidden="true" />;
}

function smooth(share: number) {
  return share * share * (3 - 2 * share);
}

/** Fills a box with an accent: its colour, its gradient, or its mesh. */
export function AccentFill({ accent, className }: { accent: Accent; className?: string }) {
  if (accent.stops.length > 1 && accent.style === "mesh") return <MeshFill accent={accent} className={className} />;
  return <span className={className} style={{ background: accentFill(accent) }} aria-hidden="true" />;
}
