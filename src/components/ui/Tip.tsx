import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

const OPEN_DELAY_MS = 320;

type TipSide = "top" | "bottom";

export interface TipProps {
  /** What the control does, in a few words (the detail that used to be on screen). */
  content: ReactNode;
  /** Keys shown as caps after the text, e.g. ["Ctrl", "Enter"] or "Shift+click". */
  shortcut?: string | string[];
  side?: TipSide;
  /** Also opens on click/tap (for ⓘ hints, which do nothing else; needed on touch screens). */
  openOnClick?: boolean;
  /** One focusable element (button, link, input) that gets the hover/focus handlers. */
  children: ReactElement;
}

/** Keys of a shortcut drawn as small caps. */
export function Keys({ keys, className = "" }: { keys: string | string[]; className?: string }) {
  const list = Array.isArray(keys) ? keys : keys.split("+").map((key) => key.trim()).filter(Boolean);
  return (
    <span className={`inline-flex items-center gap-0.5 ${className}`}>
      {list.map((key, index) => (
        <kbd
          key={`${key}-${index}`}
          className="min-w-[1.25rem] rounded border border-border-strong bg-surface-muted px-1 text-center font-sans text-[10.5px] font-medium leading-[1.15rem] text-foreground-muted"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}

/**
 * The app's tooltip: replaces explanatory sentences on screen. Opens on hover
 * after a short delay and at once on keyboard focus; it is also the element's
 * accessible description.
 */
export function Tip({ content, shortcut, side = "top", openOnClick = false, children }: TipProps) {
  const id = useId();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef(0);
  const bubble = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setAnchor(null);
    setPosition(null);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!anchor) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && hide();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
    };
  }, [anchor, hide]);

  useLayoutEffect(() => {
    const element = bubble.current;
    if (!anchor || !element) return;
    const margin = 8;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, anchor.left + anchor.width / 2 - width / 2));
    const above = anchor.top - height - 6;
    const below = anchor.bottom + 6;
    const top = side === "top" ? (above >= margin ? above : below) : below + height + margin <= window.innerHeight ? below : above;
    setPosition({ left, top });
  }, [anchor, side]);

  if (!isValidElement(children) || content == null || content === "") return children;
  const props = children.props as Record<string, unknown>;
  const chain = <E,>(name: string, own: (event: E) => void) => (event: E) => {
    own(event);
    (props[name] as ((event: E) => void) | undefined)?.(event);
  };

  const trigger = cloneElement(children as ReactElement<Record<string, unknown>>, {
    "aria-describedby": anchor ? id : (props["aria-describedby"] as string | undefined),
    onMouseEnter: chain<MouseEvent<HTMLElement>>("onMouseEnter", (event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setAnchor(rect), OPEN_DELAY_MS);
    }),
    onMouseLeave: chain<MouseEvent<HTMLElement>>("onMouseLeave", hide),
    onMouseDown: chain<MouseEvent<HTMLElement>>("onMouseDown", (event) => {
      if (!openOnClick) hide();
      else {
        window.clearTimeout(timer.current);
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor((current) => (current ? null : rect));
      }
    }),
    onFocus: chain<FocusEvent<HTMLElement>>("onFocus", (event) => {
      if (event.currentTarget.matches(":focus-visible")) setAnchor(event.currentTarget.getBoundingClientRect());
    }),
    onBlur: chain<FocusEvent<HTMLElement>>("onBlur", hide),
  });

  return (
    <>
      {trigger}
      {anchor &&
        createPortal(
          <div
            ref={bubble}
            id={id}
            role="tooltip"
            data-lyceum-floating=""
            className="pointer-events-none fixed z-[200] max-w-[18rem] rounded-md border border-border-strong bg-overlay px-2.5 py-1.5 text-xs leading-5 text-foreground shadow-xl"
            style={position ?? { left: -9999, top: -9999 }}
          >
            {content}
            {shortcut && <Keys keys={shortcut} className="ml-2 align-middle" />}
          </div>,
          document.body,
        )}
    </>
  );
}

/** A quiet ⓘ next to a label: the detail lives in its tip, not on screen. */
export function InfoHint({ text, label, className = "" }: { text: ReactNode; label?: string; className?: string }) {
  return (
    <Tip content={text} openOnClick>
      <button
        type="button"
        aria-label={typeof text === "string" ? text : label}
        onClick={(event) => event.preventDefault()}
        className={`inline-grid h-5 w-5 flex-shrink-0 place-items-center rounded-full align-middle text-foreground-subtle transition-colors hover:text-foreground focus-visible:text-foreground ${className}`}
      >
        <Info size={13} />
      </button>
    </Tip>
  );
}
