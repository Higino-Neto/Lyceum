import "./selection.css";

export {
  SELECTION_FADE_MS,
  SELECTION_MOTION_ATTRIBUTE,
  SELECTION_RADIUS_PX,
  SEPIA_SELECTION,
  applySelectionMotion,
  buildSelectionCss,
  currentAccentColor,
  resolveSelectionColor,
  type SelectionCssOptions,
  type SelectionSurface,
} from "./tokens";

/** Class that gives a reading surface the shared native selection colours. */
export const READING_SELECTION_CLASS = "lyceum-reading-selection";
