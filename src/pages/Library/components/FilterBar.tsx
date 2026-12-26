import { ArrowDownUp, ChevronDown, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import LibraryFilters, { type LibraryFiltersProps } from "../../../features/library/catalog/LibraryFilters";
import { SORT_LABELS, SORT_MENU, type SortOption } from "../../../features/library/model/filterOptions";
import type { LibraryFileTypeFilter } from "../../../types/LibraryTypes";
import { useTranslation } from "../../../i18n";

const ICON_SIZE = 15;
const STROKE_WIDTH = 1.6;

export type { SortOption };
export type FileTypeFilter = LibraryFileTypeFilter;

interface FilterBarProps extends LibraryFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
}

export default function FilterBar({ search, onSearchChange, ...filters }: FilterBarProps) {
  return (
    <section className="mb-3 flex min-w-0 items-center gap-2 sm:mb-4">
      <SearchInput value={search} onChange={onSearchChange} />
      <LibraryFilters {...filters} />
    </section>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation();

  return (
    <div className="relative min-w-0 flex-[1_1_220px]">
      <Search
        size={ICON_SIZE}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-subtle"
        strokeWidth={STROKE_WIDTH}
      />
      <input
        ref={inputRef}
        type="text"
        onKeyDown={(event) => { if (event.key === "Escape" && value) { event.stopPropagation(); onChange(""); } }}
        placeholder={placeholder ?? t("library:filters.searchPlaceholder")}
        aria-label={placeholder ?? t("library:filters.searchPlaceholder")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-sm border border-border bg-surface pl-9 pr-9 text-sm text-foreground outline-none placeholder:text-input-placeholder transition-colors focus-visible:border-primary"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
          title={t("library:filters.clearSearch")}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function SortSelect({
  value,
  onChange,
  offered = SORT_MENU,
}: {
  value: SortOption;
  onChange: (value: SortOption) => void;
  offered?: SortOption[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const options = offered.includes(value) ? offered : [value, ...offered];

  return (
    <div ref={ref} className="relative min-w-0 flex-[1_1_140px] sm:ml-auto sm:flex-none">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="flex h-9 w-full cursor-pointer items-center gap-1.5 rounded-sm border border-border bg-surface px-2 text-xs text-foreground hover:border-border-strong sm:w-auto"
      >
        <ArrowDownUp size={ICON_SIZE} className="shrink-0 text-foreground-subtle" strokeWidth={STROKE_WIDTH} />
        <span className="min-w-0 flex-1 truncate text-left sm:min-w-[90px]">
          {t(SORT_LABELS[value])}
        </span>
        <ChevronDown size={12} className={`shrink-0 text-foreground-subtle transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 min-w-[180px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-sm border border-border-strong bg-surface shadow-xl">
          {options.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => {
                onChange(opt);
                setOpen(false);
              }}
              className={`flex w-full cursor-pointer items-center px-3 py-2 text-left text-xs transition-colors hover:bg-surface-muted hover:text-foreground ${
                value === opt ? "text-primary" : "text-foreground"
              }`}
            >
              {opt === value ? (
                <span className="mr-2 text-primary">✓</span>
              ) : (
                <span className="mr-2 w-3" />
              )}
              {t(SORT_LABELS[opt])}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
