import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Download,
  Library,
  Link2,
  MoreHorizontal,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { NOTE_COLORS, type NoteColor, type NoteFilter, type NoteOrder, type NoteSourceSummary } from "../../../../core/notes";
import { useTranslation } from "../../../../i18n";
import { NOTE_SWATCHES } from "../../noteColors";

export const ALL_SCOPE = "all";
export const LOOSE_SCOPE = "loose";

interface NotebookToolbarProps {
  title: string;
  count: number;
  following: boolean;
  followed: { key: string; title: string } | null;
  scope: string;
  sources: NoteSourceSummary[];
  onFollow: () => void;
  onPickScope: (key: string) => void;
  query: string;
  onQuery: (value: string) => void;
  onSearchKey: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  colors: NoteColor[];
  onColors: (colors: NoteColor[]) => void;
  kind: NoteFilter["kind"];
  onKind: (kind: NoteFilter["kind"]) => void;
  order: NoteOrder;
  onOrder: (order: NoteOrder) => void;
  showOrder: boolean;
  /** Opens the Notes page (every book, search, graph). */
  onOpenNotesPage: () => void;
  onExport: () => void;
  canExport: boolean;
  onNewNote: () => void;
  onClose: () => void;
}

/** A small floating panel anchored under its trigger; closes on Esc or outside click. */
function Popover({ open, onClose, align = "left", children }: { open: boolean; onClose: () => void; align?: "left" | "right"; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, open]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      className={`absolute top-full z-40 mt-1 min-w-[220px] rounded-md border border-border-strong bg-overlay p-1 text-sm shadow-xl backdrop-blur ${align === "right" ? "right-0" : "left-0"}`}
    >
      {children}
    </div>
  );
}

function IconButton({ label, onClick, active = false, badge = false, disabled = false, children }: {
  label: string; onClick: () => void; active?: boolean; badge?: boolean; disabled?: boolean; children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`relative flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-35 ${active ? "bg-primary-muted text-primary" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
    >
      {children}
      {badge && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary" />}
    </button>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  return (
    <div className="flex rounded-md bg-surface-muted p-0.5">
      {options.map(([option, label]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={`flex-1 rounded-sm px-2 py-1 text-xs transition-colors ${value === option ? "bg-surface text-foreground shadow-sm" : "text-foreground-muted hover:text-foreground"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * The Caderno's single toolbar row: what is shown (the title is the scope
 * menu), then search, filters, view and the rest in a menu. Everything that
 * is not needed to write a note stays one click away instead of on screen.
 */
export function NotebookToolbar(props: NotebookToolbarProps) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<"scope" | "filters" | "more" | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const close = () => setMenu(null);
  const toggle = (name: NonNullable<typeof menu>) => setMenu((current) => (current === name ? null : name));
  const filtersActive = props.colors.length > 0 || props.kind !== "all" || (props.showOrder && props.order !== "text");
  const searching = searchOpen || Boolean(props.query);

  useEffect(() => {
    if (searchOpen) props.searchRef.current?.focus();
  }, [props.searchRef, searchOpen]);

  const scopeItem = (key: string, label: string, extra?: ReactNode, onClick?: () => void) => {
    const selected = key === "__follow" ? props.following : !props.following && props.scope === key;
    return (
      <button
        key={key}
        type="button"
        onClick={() => {
          (onClick ?? (() => props.onPickScope(key)))();
          close();
        }}
        className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs ${selected ? "bg-primary-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
      >
        <span className="w-3.5 flex-shrink-0">{selected && <Check size={13} className="text-primary" />}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {extra}
      </button>
    );
  };

  return (
    <header className="relative flex h-11 flex-shrink-0 items-center gap-1 border-b border-border/60 px-2">
      {searching ? (
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-surface-muted px-2">
          <Search size={14} className="flex-shrink-0 text-foreground-subtle" />
          <input
            ref={props.searchRef}
            value={props.query}
            onChange={(event) => props.onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                props.onQuery("");
                setSearchOpen(false);
                return;
              }
              props.onSearchKey(event);
            }}
            onBlur={() => !props.query && setSearchOpen(false)}
            placeholder={t("notes:notebook.search")}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-input-placeholder"
          />
          <button
            type="button"
            aria-label={t("notes:notebook.clearSearch")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              props.onQuery("");
              setSearchOpen(false);
            }}
            className="text-foreground-subtle hover:text-foreground"
          >
            <X size={13} />
          </button>
        </label>
      ) : (
        <div className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() => toggle("scope")}
            aria-haspopup="menu"
            aria-expanded={menu === "scope"}
            title={t("notes:notebook.scopeLabel")}
            className="flex h-8 max-w-full items-center gap-1.5 rounded-md px-2 text-left transition-colors hover:bg-surface-muted"
          >
            {props.following && <Link2 size={13} className="flex-shrink-0 text-primary" aria-label={t("notes:notebook.followingHint")} />}
            <span className="truncate text-sm font-semibold text-foreground">{props.title}</span>
            <span className="flex-shrink-0 text-xs tabular-nums text-foreground-subtle">{props.count}</span>
            <ChevronDown size={13} className="flex-shrink-0 text-foreground-subtle" />
          </button>
          <Popover open={menu === "scope"} onClose={close}>
            <div className="max-h-80 w-[280px] overflow-y-auto">
              {props.followed && scopeItem("__follow", t("notes:notebook.follow", { title: props.followed.title }), <Link2 size={12} className="text-primary" />, props.onFollow)}
              {scopeItem(ALL_SCOPE, t("notes:notebook.allNotes"))}
              {props.sources.length > 0 && <div className="my-1 h-px bg-border" />}
              {props.sources.map((source) => scopeItem(source.key, source.title, <span className="text-[11px] tabular-nums text-foreground-subtle">{source.noteCount}</span>))}
              <div className="my-1 h-px bg-border" />
              {scopeItem(LOOSE_SCOPE, t("notes:notebook.looseNotes"))}
            </div>
          </Popover>
        </div>
      )}

      {!searching && (
        <IconButton label={`${t("notes:notebook.searchShort")} ( / )`} onClick={() => setSearchOpen(true)}>
          <Search size={15} />
        </IconButton>
      )}

      <div className="relative">
        <IconButton label={t("notes:notebook.filters")} onClick={() => toggle("filters")} active={menu === "filters"} badge={filtersActive}>
          <SlidersHorizontal size={15} />
        </IconButton>
        <Popover open={menu === "filters"} onClose={close} align="right">
          <div className="w-[240px] space-y-3 p-2">
            <div>
              <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">{t("notes:color.label")}</p>
              <div className="flex items-center gap-1">
                {NOTE_COLORS.map((color) => {
                  const active = props.colors.includes(color);
                  return (
                    <button
                      key={color}
                      type="button"
                      aria-pressed={active}
                      title={t("notes:notebook.filterColor", { color: t(`notes:color.${color}`) })}
                      aria-label={t("notes:notebook.filterColor", { color: t(`notes:color.${color}`) })}
                      onClick={() => props.onColors(active ? props.colors.filter((item) => item !== color) : [...props.colors, color])}
                      className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface-muted"
                    >
                      <span
                        className={`h-4 w-4 rounded-full transition-all ${active ? "ring-2 ring-foreground/70 ring-offset-2 ring-offset-overlay" : props.colors.length ? "opacity-35" : ""}`}
                        style={{ backgroundColor: NOTE_SWATCHES[color] }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">{t("notes:notebook.kindLabel")}</p>
              <Segmented
                value={props.kind ?? "all"}
                onChange={props.onKind}
                options={[["all", t("notes:notebook.kindAll")], ["written", t("notes:notebook.kindWritten")], ["highlights", t("notes:notebook.kindHighlights")]]}
              />
            </div>
            {props.showOrder && (
              <div>
                <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-foreground-subtle">{t("notes:notebook.orderLabel")}</p>
                <Segmented
                  value={props.order}
                  onChange={props.onOrder}
                  options={[["text", t("notes:notebook.orderText")], ["recent", t("notes:notebook.orderRecent")]]}
                />
              </div>
            )}
            {filtersActive && (
              <button
                type="button"
                onClick={() => {
                  props.onColors([]);
                  props.onKind("all");
                  props.onOrder("text");
                }}
                className="text-xs text-primary hover:underline"
              >
                {t("notes:notebook.clearFilters")}
              </button>
            )}
          </div>
        </Popover>
      </div>

      <div className="relative">
        <IconButton label={t("notes:notebook.more")} onClick={() => toggle("more")} active={menu === "more"}>
          <MoreHorizontal size={15} />
        </IconButton>
        <Popover open={menu === "more"} onClose={close} align="right">
          <button
            type="button"
            disabled={!props.canExport}
            onClick={() => {
              close();
              props.onExport();
            }}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:opacity-40"
          >
            <Download size={13} />
            {t("notes:notebook.export")}
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              props.onOpenNotesPage();
            }}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground"
          >
            <Library size={13} />
            {t("notes:notebook.openNotesPage")}
          </button>
        </Popover>
      </div>

      <button
        type="button"
        onClick={props.onNewNote}
        title={t("notes:notebook.newNote")}
        aria-label={t("notes:notebook.newNote")}
        className="ml-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
      >
        <Plus size={15} />
      </button>
      <IconButton label={`${t("notes:notebook.close")} (Ctrl+Shift+N)`} onClick={props.onClose}>
        <X size={15} />
      </IconButton>
    </header>
  );
}
