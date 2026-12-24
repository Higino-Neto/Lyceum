import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type Ref } from "react";
import { createPortal } from "react-dom";
import { hexToHsv, hsvToHex, type Hsv } from "../../lib/hsv";

const MARGIN = 8;
const SEND_DELAY_MS = 80;

interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  label: string;
  /** The button; gets what opens the picker. */
  children: (trigger: { ref: Ref<HTMLButtonElement>; onClick: () => void; "aria-expanded": boolean; "aria-haspopup": "dialog" }) => ReactElement;
}

/** A colour of the reader's own, in a small panel that always fits the window. */
export function ColorPicker({ value, onChange, label, children }: ColorPickerProps) {
  const anchor = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      {children({ ref: anchor, onClick: () => setOpen((current) => !current), "aria-expanded": open, "aria-haspopup": "dialog" })}
      {open && createPortal(<Picker anchor={anchor} value={value} label={label} onChange={onChange} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Picker({ anchor, value, label, onChange, onClose }: { anchor: { current: HTMLElement | null }; value: string; label: string; onChange: (color: string) => void; onClose: () => void }) {
  const panel = useRef<HTMLDivElement | null>(null);
  const [color, setColor] = useState(() => hexToHsv(value));
  const [typed, setTyped] = useState<string | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef(0);
  const close = useRef(onClose);
  close.current = onClose;
  const hex = hsvToHex(color);

  useLayoutEffect(() => {
    const from = anchor.current?.getBoundingClientRect();
    const size = panel.current?.getBoundingClientRect();
    if (!from || !size) return;
    const below = from.bottom + 6;
    setPlace({
      left: Math.max(MARGIN, Math.min(window.innerWidth - size.width - MARGIN, from.right - size.width)),
      top: Math.max(MARGIN, below + size.height + MARGIN <= window.innerHeight ? below : from.top - size.height - 6),
    });
    panel.current?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) close.current();
    };
    // Into the page of the book, whose clicks do not reach this window.
    const onBlur = () => close.current();
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [anchor]);

  const change = (next: Hsv) => {
    setColor(next);
    setTyped(null);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(hsvToHex(next)), SEND_DELAY_MS);
  };
  const pickShade = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!(event.buttons & 1)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.getBoundingClientRect();
    const part = (at: number, start: number, size: number) => Math.max(0, Math.min(1, (at - start) / size));
    change({ ...color, s: part(event.clientX, box.left, box.width), v: 1 - part(event.clientY, box.top, box.height) });
  };

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-lyceum-floating=""
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
        anchor.current?.focus();
      }}
      className="fixed z-[200] w-56 rounded-md border border-border-strong bg-surface p-3 shadow-xl outline-none"
      style={place ?? { left: -9999, top: -9999 }}
    >
      <div
        onPointerDown={pickShade}
        onPointerMove={pickShade}
        className="relative h-32 cursor-crosshair touch-none rounded-sm"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${color.h} 100% 50%))` }}
      >
        <span
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]"
          style={{ left: `${color.s * 100}%`, top: `${(1 - color.v) * 100}%`, background: hex }}
        />
      </div>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={359}
        value={Math.round(color.h)}
        onChange={(event) => change({ ...color, h: Number(event.target.value) })}
        className="lyceum-hue mt-3 h-3 w-full cursor-pointer appearance-none rounded-full"
        style={{ background: "linear-gradient(to right, red, yellow, lime, aqua, blue, magenta, red)" }}
      />
      <div className="mt-3 flex items-center gap-2">
        <span className="h-8 w-8 flex-shrink-0 rounded-sm border border-border-strong" style={{ background: hex }} />
        <input
          aria-label="HEX"
          value={typed ?? hex.toUpperCase()}
          maxLength={7}
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const text = event.target.value.trim();
            const next = text.startsWith("#") ? text : `#${text}`;
            if (/^#[0-9a-f]{6}$/i.test(next)) change(hexToHsv(next));
            setTyped(text);
          }}
          onBlur={() => setTyped(null)}
          className="h-8 min-w-0 flex-1 rounded-sm border border-border bg-background px-2 font-mono text-xs uppercase text-foreground outline-none focus:border-border-strong"
        />
      </div>
    </div>
  );
}
