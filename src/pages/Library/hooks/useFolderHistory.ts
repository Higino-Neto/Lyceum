import { useCallback, useEffect, useRef, useState } from "react";

const KEPT = 50;

interface History<T> { places: T[]; at: number }

/** Back and forward through the places seen, however they were reached. */
export function useFolderHistory<T extends string | null>(place: T, onGo: (place: T) => void) {
  const [history, setHistory] = useState<History<T>>({ places: [place], at: 0 });
  const goRef = useRef(onGo);
  goRef.current = onGo;

  useEffect(() => {
    setHistory((current) => {
      if (current.places[current.at] === place) return current;
      const places = [...current.places.slice(0, current.at + 1), place].slice(-KEPT);
      return { places, at: places.length - 1 };
    });
  }, [place]);

  const step = useCallback((by: 1 | -1) => {
    const at = history.at + by;
    if (at < 0 || at >= history.places.length) return;
    // Moved first, so the effect above finds itself in the right place.
    setHistory({ ...history, at });
    goRef.current(history.places[at]!);
  }, [history]);

  return {
    back: history.at > 0 ? () => step(-1) : undefined,
    forward: history.at < history.places.length - 1 ? () => step(1) : undefined,
  };
}
