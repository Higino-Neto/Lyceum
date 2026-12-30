import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight } from "lucide-react";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Keys that do the same, shown at the right. */
  keys?: string;
  disabled?: boolean;
  /** Why it is disabled, or more of what it does. */
  hint?: string;
  danger?: boolean;
  /** Makes it a choice that is on or off. */
  checked?: boolean;
  /** Opens beside the item instead of doing something. */
  items?: ContextMenuEntry[];
  onSelect?: () => void;
}

/** An item, or a line between two groups. */
export type ContextMenuEntry = ContextMenuItem | "separator";

interface ContextMenuProps {
  /** Where the pointer was, in the window. */
  x: number;
  y: number;
  label: string;
  /** What the menu acts on, above the items. */
  title?: ReactNode;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

const MARGIN = 8;
/** A menu opened low in the window keeps away from its bottom edge. */
const BOTTOM_MARGIN = 80;
const PANEL = "w-60 overflow-y-auto rounded-sm border border-border-strong bg-surface py-1 shadow-xl";
const isItem = (entry: ContextMenuEntry): entry is ContextMenuItem => entry !== "separator";

function MenuList({ entries, label, title, focusFirst, onClose, onBack, place }: {
  entries: ContextMenuEntry[];
  label: string;
  title?: ReactNode;
  focusFirst: boolean;
  /** Closes the whole menu. */
  onClose: () => void;
  /** Closes this submenu only; the first level has none. */
  onBack?: () => void;
  /** Corner of the list for its size. */
  place: (width: number, height: number) => { left: number; top: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const [open, setOpen] = useState<{ id: string; box: DOMRect; byKey: boolean } | null>(null);

  const placeRef = useRef(place);
  placeRef.current = place;
  useLayoutEffect(() => {
    const box = ref.current!.getBoundingClientRect();
    const wanted = placeRef.current(box.width, box.height);
    setPosition({ left: wanted.left, top: Math.max(MARGIN, Math.min(wanted.top, window.innerHeight - box.height - BOTTOM_MARGIN)) });
    if (focusFirst) (ref.current!.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? ref.current)?.focus();
    else if (!onBack) ref.current!.focus();
  // Placed once: the menu must not move under the pointer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...ref.current!.querySelectorAll<HTMLButtonElement>(":scope > [role^=menuitem]:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (index: number) => { setOpen(null); items[(index + items.length) % items.length]?.focus(); };
    if (event.key === "ArrowDown") focus(at + 1);
    else if (event.key === "ArrowUp") focus(at < 0 ? -1 : at - 1);
    else if (event.key === "Home") focus(0);
    else if (event.key === "End") focus(-1);
    else if (event.key === "ArrowRight" && items[at]?.ariaHasPopup) items[at].click();
    else if (event.key === "ArrowLeft" && onBack) onBack();
    else if (event.key === "Escape") onClose();
    else if (event.key === "Tab") onClose();
    else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey) {
      const letter = event.key.toLocaleLowerCase();
      const next = [...items.slice(at + 1), ...items.slice(0, at + 1)].find((item) => item.textContent?.trim().toLocaleLowerCase().startsWith(letter));
      next?.focus();
    } else return; // Enter and Space press the button by themselves.
    event.preventDefault();
    event.stopPropagation();
  };

  const child = open ? entries.filter(isItem).find((entry) => entry.id === open.id) : undefined;
  return (
    <>
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={`fixed z-[200] outline-none [--focus-ring:transparent] ${PANEL}`}
        style={{ ...position, maxHeight: `calc(100vh - ${MARGIN * 2}px)` }}
      >
        {title && <div role="presentation" className="truncate px-3 pb-1.5 pt-1 text-[11px] text-foreground-subtle">{title}</div>}
        {entries.map((entry, index) => isItem(entry) ? (
          <button
            key={entry.id}
            type="button"
            role={entry.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={entry.checked}
            aria-haspopup={entry.items ? "menu" : undefined}
            aria-expanded={entry.items ? open?.id === entry.id : undefined}
            disabled={entry.disabled}
            title={entry.hint}
            onPointerEnter={(event) => {
              if (event.pointerType === "touch") return;
              event.currentTarget.focus({ preventScroll: true });
              setOpen(entry.items && !entry.disabled ? { id: entry.id, box: event.currentTarget.getBoundingClientRect(), byKey: false } : null);
            }}
            onClick={(event) => {
              if (entry.items) {
                setOpen({ id: entry.id, box: event.currentTarget.getBoundingClientRect(), byKey: event.detail === 0 });
                return;
              }
              onClose();
              entry.onSelect?.();
            }}
            className={`flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-xs outline-none [--focus-ring:transparent] focus:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40 ${
              open?.id === entry.id ? "bg-surface-muted" : ""
            } ${entry.danger ? "text-destructive" : "text-foreground"}`}
          >
            {entry.icon && <span className={entry.danger ? "" : "text-foreground-subtle"} aria-hidden>{entry.icon}</span>}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            {entry.keys && <kbd className="font-sans text-[11px] text-foreground-subtle">{entry.keys}</kbd>}
            {entry.checked && <Check size={13} className="shrink-0 text-primary" aria-hidden />}
            {entry.items && <ChevronRight size={13} className="shrink-0 text-foreground-subtle" aria-hidden />}
          </button>
        ) : <div key={`line-${index}`} role="separator" className="my-1 border-t border-border" />)}
      </div>
      {open && child?.items && (
        <MenuList
          key={child.id}
          entries={child.items}
          label={child.label}
          focusFirst={open.byKey}
          onClose={onClose}
          onBack={() => {
            setOpen(null);
            ref.current?.querySelector<HTMLElement>("[aria-expanded=true]")?.focus();
          }}
          // Beside the item; to the left where the right has no room.
          place={(width) => ({
            left: open.box.right + width + MARGIN > window.innerWidth ? Math.max(MARGIN, open.box.left - width + 2) : open.box.right - 2,
            top: open.box.top - 5,
          })}
        />
      )}
    </>
  );
}

/** Menu of the right button, with submenus. Works with the pointer and with the keyboard. */
export default function ContextMenu({ x, y, label, title, entries, onClose }: ContextMenuProps) {
  const host = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(document.activeElement);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => {
    (returnTo.current as HTMLElement | null)?.focus?.({ preventScroll: true });
    onCloseRef.current();
  }, []);

  useEffect(() => {
    const outside = (event: Event) => {
      if (!host.current?.contains(event.target as Node)) onCloseRef.current();
    };
    const leave = () => onCloseRef.current();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("resize", leave);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("resize", leave);
      window.removeEventListener("blur", leave);
    };
  }, []);

  return createPortal(
    // Drawn in the body, but React still sends its events to the page around it.
    <div ref={host} onClick={(event) => event.stopPropagation()} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
      <MenuList
        entries={entries}
        label={label}
        title={title}
        focusFirst={false}
        onClose={close}
        place={(width) => ({ left: Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN)), top: y })}
      />
    </div>,
    document.body,
  );
}
