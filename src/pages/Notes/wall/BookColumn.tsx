import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { BookOpen, Globe, Loader2, NotebookPen, Search, Tablet, X } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { Found } from "./StickyNote";

export interface ColumnItem {
  key: string;
  title: string;
  cover?: string | null;
  kind: "book" | "web" | "loose";
  count: number;
}

interface ColumnProps {
  searchRef: Ref<HTMLInputElement>;
  query: string;
  onQuery: (query: string) => void;
  searchLabel: string;
  /** What is chosen, which is kept in view. */
  selected: string | null;
  kindle?: { busy: boolean; bring: () => void };
}

interface BookColumnProps extends ColumnProps {
  allLabel: string;
  allCount: number;
  items: ColumnItem[];
  /** With null for every book. */
  onSelect: (key: string | null) => void;
}

/** The search and what the wall can show. In a narrow window, a strip above the wall. */
export function WallColumn({ searchRef, query, onQuery, searchLabel, selected, kindle, label, children }: ColumnProps & { label: string; children: ReactNode }) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    listRef.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  return (
    <nav aria-label={label} className="flex min-w-0 shrink-0 items-center gap-1.5 border-b border-border bg-surface px-3.5 py-2.5 min-[901px]:w-[272px] min-[901px]:flex-col min-[901px]:items-stretch min-[901px]:gap-0 min-[901px]:border-b-0 min-[901px]:border-r min-[901px]:p-0">
      <div className="flex w-[240px] shrink-0 gap-1 min-[901px]:w-auto min-[901px]:px-3 min-[901px]:pb-3 min-[901px]:pt-3.5">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-border bg-background px-3 focus-within:border-border-strong">
          <Search size={16} aria-hidden className="shrink-0 text-foreground-subtle" />
          <input
            ref={searchRef}
            type="text"
            value={query}
            aria-label={searchLabel}
            placeholder={searchLabel}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              onQuery("");
              event.currentTarget.blur();
            }}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-foreground-subtle"
          />
          {query && (
            <button type="button" onClick={() => onQuery("")} title={t("notes:notebook.clearSearch")} aria-label={t("notes:notebook.clearSearch")} className="text-foreground-subtle hover:text-foreground">
              <X size={15} />
            </button>
          )}
        </label>
        {kindle && (
          <button
            type="button"
            onClick={kindle.bring}
            disabled={kindle.busy}
            title={t("notes:kindle.hint")}
            aria-label={t("notes:kindle.bring")}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:opacity-60"
          >
            {kindle.busy ? <Loader2 size={18} className="animate-spin" /> : <Tablet size={18} />}
          </button>
        )}
      </div>

      <div ref={listRef} className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto min-[901px]:min-h-0 min-[901px]:flex-col min-[901px]:items-stretch min-[901px]:gap-0 min-[901px]:overflow-y-auto min-[901px]:px-3 min-[901px]:pb-3.5">
        {children}
      </div>
    </nav>
  );
}

/** The books with something in them. */
export function BookColumn({ allLabel, allCount, items, onSelect, ...column }: BookColumnProps) {
  const { t } = useTranslation();
  const { selected, query } = column;
  const books = items.filter(({ kind }) => kind === "book");
  const others = items.filter(({ kind }) => kind !== "book");
  return (
    <WallColumn {...column} label={t("notes:page.viewBooks")}>
      <Row current={selected === null} count={allCount} onClick={() => onSelect(null)}>
        <span className="flex-1 font-semibold">{allLabel}</span>
      </Row>
      {books.map((item) => (
        <Row key={item.key} current={selected === item.key} count={item.count} title={item.title} onClick={() => onSelect(item.key)} narrow>
          <Cover item={item} className="h-[54px] w-9 text-base" />
          <span className="line-clamp-2 flex-1 font-semibold leading-snug max-[900px]:hidden"><Found text={item.title} query={query} /></span>
        </Row>
      ))}
      {others.length > 0 && <div className="mx-2.5 my-2.5 h-px shrink-0 bg-border max-[900px]:hidden" />}
      {others.map((item) => (
        <Row key={item.key} current={selected === item.key} count={item.count} title={item.title} onClick={() => onSelect(item.key)} narrow>
          <Cover item={item} className="h-9 w-9 text-base" />
          <span className="line-clamp-2 flex-1 font-semibold leading-snug max-[900px]:hidden"><Found text={item.title} query={query} /></span>
        </Row>
      ))}
    </WallColumn>
  );
}

export function Row({ current, count, title, onClick, narrow = false, children }: { current: boolean; count: number; title?: string; onClick: () => void; narrow?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-current={current}
      title={title}
      onClick={onClick}
      className={`flex min-h-11 shrink-0 items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${narrow ? "max-[900px]:px-1.5" : ""} ${current ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:bg-surface-muted/60 hover:text-foreground"} ${count === 0 && !current ? "opacity-40" : ""}`}
    >
      {children}
      <span className={`text-[13px] tabular-nums text-foreground-subtle ${narrow ? "max-[900px]:hidden" : ""}`}>{count || ""}</span>
    </button>
  );
}

/** The cover of a book or, without one, its initial. */
export function Cover({ item, className }: { item: Pick<ColumnItem, "title" | "cover" | "kind">; className: string }) {
  if (item.cover) return <img src={item.cover} alt="" className={`shrink-0 rounded-[3px] object-cover ${className}`} />;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-[3px] bg-surface-muted font-serif font-semibold text-foreground-muted ${className}`}>
      {item.kind === "web" ? <Globe size={17} /> : item.kind === "loose" ? <NotebookPen size={17} /> : [...item.title][0] ?? <BookOpen size={17} />}
    </span>
  );
}
