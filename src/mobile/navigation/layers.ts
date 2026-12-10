import { useEffect, useRef } from "react";
import { BACK_EVENT } from "../useBackNavigation";

/**
 * Overlay layers (sheets, dialogs, menus) that the Android back button closes
 * before navigating. The most recently opened layer closes first.
 */
type Layer = { id: number; close: () => void };
const layers: Layer[] = [];
let nextId = 1;

export function pushLayer(close: () => void) {
  const layer = { id: nextId++, close };
  layers.push(layer);
  return () => {
    const index = layers.findIndex((item) => item.id === layer.id);
    if (index >= 0) layers.splice(index, 1);
  };
}

export function closeTopLayer(): boolean {
  const layer = layers.pop();
  if (!layer) return false;
  layer.close();
  return true;
}

export function layerCount() {
  return layers.length;
}

/** Registers `onClose` as a back-closable layer while `open` is true. */
export function useLayer(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    return pushLayer(() => closeRef.current());
  }, [open]);
}

/**
 * Components written for 1.x listen for a cancelable `lyceum:back` event
 * (word sheet, EPUB panels). They get the first chance to handle back.
 */
export function dispatchLegacyBack(): boolean {
  const event = new Event(BACK_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
