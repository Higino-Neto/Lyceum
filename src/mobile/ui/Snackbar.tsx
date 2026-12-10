/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface SnackbarOptions {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
  /** Positions the bar at the screen bottom (reader, no tab bar). */
  immersive?: boolean;
}

interface SnackbarState extends SnackbarOptions { id: number }

const Context = createContext<{ show: (options: SnackbarOptions) => void; dismiss: () => void } | null>(null);

/** One snackbar at a time, with an optional action such as "Undo". */
export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<SnackbarState | null>(null);
  const counter = useRef(0);
  const dismiss = useCallback(() => setCurrent(null), []);
  const show = useCallback((options: SnackbarOptions) => {
    counter.current += 1;
    setCurrent({ ...options, id: counter.current });
  }, []);
  useEffect(() => {
    if (!current) return undefined;
    const timer = window.setTimeout(() => setCurrent((value) => (value?.id === current.id ? null : value)), current.durationMs ?? 4500);
    return () => window.clearTimeout(timer);
  }, [current]);
  const value = useMemo(() => ({ show, dismiss }), [dismiss, show]);
  return (
    <Context.Provider value={value}>
      {children}
      {current && (
        <div key={current.id} className="m-snackbar" role="status" aria-live="polite" data-immersive={current.immersive ? "true" : undefined}>
          <span className="m-snackbar-text">{current.message}</span>
          {current.actionLabel && (
            <button type="button" className="m-snackbar-action" onClick={() => { current.onAction?.(); setCurrent(null); }}>
              {current.actionLabel}
            </button>
          )}
        </div>
      )}
    </Context.Provider>
  );
}

export function useSnackbar() {
  const value = useContext(Context);
  if (!value) throw new Error("SnackbarProvider missing");
  return value;
}
