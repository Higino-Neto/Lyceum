import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { useTranslation } from "../../i18n";
import { categoryLabel, groupCategories, type CategoryOption } from "./categories";
import { recentCategoryIds, rememberCategory } from "./recentCategories";

interface CategorySelectProps {
  value: string;
  onChange: (id: string) => void;
  categories: Array<{ id: string; name: string }>;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  /** When set, the list starts with this choice, which clears the category. */
  allLabel?: string;
  /** False when the ids are not the ones of the reading log. */
  remember?: boolean;
}

const PANEL_HEIGHT = 340;
const PANEL_WIDTH = 260;

/** Searchable category picker, grouped by subject, with the last ones used on top. */
export default function CategorySelect({ value, onChange, categories, placeholder, className = "", ariaLabel, allLabel, remember = true }: CategorySelectProps) {
  const { t } = useTranslation();
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const open = anchor !== null;

  const sections = useMemo(() => {
    if (!open) return [];
    const groups = groupCategories(categories, t, query);
    if (query.trim()) return groups;
    const recent = !remember ? [] : recentCategoryIds().flatMap((id): CategoryOption[] => {
      const category = categories.find((item) => item.id === id);
      return category ? [{ id, label: categoryLabel(category.name, t) }] : [];
    });
    return [
      ...(allLabel ? [{ id: "all", label: "", options: [{ id: "", label: allLabel }] }] : []),
      ...(recent.length ? [{ id: "recent", label: t("reading:categories.recent"), options: recent }] : []),
      ...groups,
    ];
  }, [allLabel, categories, open, query, remember, t]);
  const options = sections.flatMap((section) => section.options);

  const close = (focusTrigger = true) => {
    setAnchor(null);
    setQuery("");
    setActive(0);
    if (focusTrigger) trigger.current?.focus();
  };
  const choose = (option: CategoryOption | undefined) => {
    if (!option) return;
    if (option.id && remember) rememberCategory(option.id);
    onChange(option.id);
    close();
  };

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || trigger.current?.contains(target)) return;
      setAnchor(null);
      setQuery("");
      setActive(0);
    };
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) panel.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => Math.max(0, Math.min(options.length - 1, current + step)));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      close();
    }
  };

  const selected = categories.find((category) => category.id === value);
  const width = anchor ? Math.max(PANEL_WIDTH, anchor.width) : 0;
  const above = anchor !== null && anchor.bottom + PANEL_HEIGHT > window.innerHeight && anchor.top > window.innerHeight - anchor.bottom;
  let position = -1;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        onClick={() => (open ? close() : setAnchor(trigger.current!.getBoundingClientRect()))}
        onKeyDown={(event) => {
          if (open || event.key !== "ArrowDown") return;
          event.preventDefault();
          setAnchor(event.currentTarget.getBoundingClientRect());
        }}
        className={`flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-input px-3 text-left text-sm outline-none transition-colors hover:border-border-strong focus-visible:border-border-strong aria-expanded:border-border-strong ${className}`}
      >
        <span className={`truncate ${selected ? "text-foreground" : "text-foreground-subtle"}`}>
          {selected ? categoryLabel(selected.name, t) : placeholder ?? allLabel}
        </span>
        <ChevronDown size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
      </button>

      {anchor && createPortal(
        <div
          ref={panel}
          onKeyDown={onKeyDown}
          className="fixed z-[9999] flex flex-col overflow-hidden rounded-md border border-border-strong bg-surface shadow-xl"
          style={{
            width,
            maxHeight: Math.min(PANEL_HEIGHT, (above ? anchor.top : window.innerHeight - anchor.bottom) - 12),
            left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)),
            ...(above ? { bottom: window.innerHeight - anchor.top + 4 } : { top: anchor.bottom + 4 }),
          }}
        >
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
            <input
              autoFocus
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              placeholder={t("reading:categories.search")}
              aria-label={t("reading:categories.search")}
              aria-controls={listId}
              aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
              className="h-9 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-input-placeholder"
            />
          </div>
          <div id={listId} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-1">
            {options.length === 0 && <p className="px-3 py-6 text-center text-xs text-foreground-subtle">{t("reading:categories.none")}</p>}
            {sections.map((section) => (
              <div key={section.id} role="group" aria-label={section.label || undefined}>
                {section.label && <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-foreground-subtle">{section.label}</div>}
                {section.options.map((option) => {
                  position += 1;
                  const index = position;
                  return (
                    <button
                      key={option.id}
                      id={`${listId}-${index}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={option.id === value}
                      data-active={index === active}
                      onPointerMove={() => setActive(index)}
                      onClick={() => choose(option)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-[13px] ${index === active ? "bg-surface-muted text-foreground" : "text-foreground-muted"}`}
                    >
                      <span className="truncate">{option.label}</span>
                      {option.id === value && <Check size={14} className="shrink-0 text-primary" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
