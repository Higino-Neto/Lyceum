import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface PopoverProps {
  label: string;
  buttonClassName: string;
  /** What is in the button. */
  button: ReactNode;
  title?: string;
  className?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
}

const MARGIN = 8;

/** A button that opens a small panel under it. The panel is drawn over the page, so nothing cuts it. */
export default function Popover({ label, buttonClassName, button, title, className = "", children }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({ left: -9999, top: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !panelRef.current) return;
    const anchor = buttonRef.current.getBoundingClientRect();
    const { offsetWidth } = panelRef.current;
    const left = Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - offsetWidth - MARGIN));
    setStyle({ left, top: anchor.bottom + 4, maxHeight: window.innerHeight - anchor.bottom - 4 - MARGIN });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Element;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      // The menus and dialogs of the panel are drawn outside of it.
      if (target.closest?.("[role=menu],[role=dialog]")) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // This key closed the panel: it must not also clear a selection.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button ref={buttonRef} type="button" title={title} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((shown) => !shown)} className={buttonClassName}>
        {button}
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          role="group"
          aria-label={label}
          data-lyceum-floating=""
          onClick={(event) => event.stopPropagation()}
          className={`fixed z-[90] flex flex-col overflow-hidden rounded-sm border border-border-strong bg-surface shadow-xl ${className}`}
          style={style}
        >
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>,
        document.body,
      )}
    </>
  );
}
