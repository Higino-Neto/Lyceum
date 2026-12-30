import type { NoteColor } from "../../core/notes";

/**
 * Highlight colors are content, not chrome: like a physical highlighter they
 * keep their hue in every theme, only their strength adapts to the background.
 */
export const NOTE_SWATCHES: Record<NoteColor, string> = {
  yellow: "#eab308",
  green: "#22c55e",
  blue: "#3b82f6",
  pink: "#ec4899",
  purple: "#8b5cf6",
  none: "#a1a1aa",
};

const FILL_RGB: Record<NoteColor, string> = {
  yellow: "250, 204, 21",
  green: "74, 222, 128",
  blue: "96, 165, 250",
  pink: "244, 114, 182",
  purple: "167, 139, 250",
  none: "161, 161, 170",
};

export function highlightFill(color: NoteColor, theme: "light" | "dark" | string = "light"): string {
  return `rgba(${FILL_RGB[color]}, ${theme === "dark" ? 0.3 : 0.4})`;
}

export function highlightUnderline(color: NoteColor): string {
  return `rgba(${FILL_RGB[color]}, 0.95)`;
}
