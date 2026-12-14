import { useEffect, useRef, useState } from "react";
import { BookMarked, Check, FileText, Clock, Calendar, MoreHorizontal } from "lucide-react";
import { useTranslation } from "../../../../i18n";

// eslint-disable-next-line react-refresh/only-export-components -- shared with ReadingTable
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function TableMenu({ pageSize, onPageSizeChange }: { pageSize: number; onPageSizeChange: (size: number) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("dashboard:table.options")}
        aria-label={t("dashboard:table.options")}
        className="grid h-7 w-7 cursor-pointer place-items-center rounded-sm text-foreground-muted transition-colors hover:bg-surface hover:text-foreground"
      >
        <MoreHorizontal size={ICON_SIZE} strokeWidth={STROKE_WIDTH} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-8 z-30 w-48 rounded-md border border-border-strong bg-surface py-1 text-left normal-case tracking-normal shadow-xl">
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-foreground-subtle">{t("dashboard:table.rowsPerPage")}</p>
          {PAGE_SIZE_OPTIONS.map((size) => (
            <button
              key={size}
              type="button"
              role="menuitemradio"
              aria-checked={pageSize === size}
              onClick={() => {
                onPageSizeChange(size);
                setOpen(false);
              }}
              className="flex w-full cursor-pointer items-center justify-between px-3 py-1.5 text-sm text-foreground hover:bg-surface-muted"
            >
              <span className="tabular-nums">{size}</span>
              {pageSize === size && <Check size={14} className="text-primary" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ICON_SIZE = 16;
const STROKE_WIDTH = 1.5;

interface ReadingTableHeaderProps {
  /** "all" when every row on the page is selected, "some" when only part. */
  selection?: "none" | "some" | "all";
  onToggleAll?: () => void;
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
}

export default function ReadingTableHeader({ selection, onToggleAll, pageSize = 10, onPageSizeChange }: ReadingTableHeaderProps = {}) {
  const { t } = useTranslation();

  return (
    <thead className="group bg-surface-muted text-foreground-muted uppercase text-xs tracking-wider">
      <tr>
        {onToggleAll && (
          <th className="w-10 px-4 py-3">
            <input
              type="checkbox"
              className={`h-4 w-4 cursor-pointer accent-primary transition-opacity focus-visible:opacity-100 ${selection && selection !== "none" ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
              checked={selection === "all"}
              ref={(element) => { if (element) element.indeterminate = selection === "some"; }}
              onChange={onToggleAll}
              aria-label={t("dashboard:table.selectPage")}
            />
          </th>
        )}
        <th className="text-left px-4 py-3">
          <div className="flex items-center gap-2">
            <BookMarked size={ICON_SIZE - 2} strokeWidth={STROKE_WIDTH} />
            <span>{t("dashboard:table.work")}</span>
          </div>
        </th>
        <th className="text-left px-4 py-3">
          <div className="flex items-center gap-2">
            <FileText size={ICON_SIZE - 2} strokeWidth={STROKE_WIDTH} />
            <span>{t("dashboard:table.pages")}</span>
          </div>
        </th>
        <th className="text-left px-4 py-3">
          <div className="flex items-center gap-2">
            <Clock size={ICON_SIZE - 2} strokeWidth={STROKE_WIDTH} />
            <span>{t("dashboard:table.time")}</span>
          </div>
        </th>
        <th className="text-left px-4 py-3">
          <div className="flex items-center gap-2">
            <Calendar size={ICON_SIZE - 2} strokeWidth={STROKE_WIDTH} />
            <span>{t("dashboard:table.date")}</span>
          </div>
        </th>
        <th className="text-right px-4 py-3">
          <div className="flex items-center justify-end gap-2">
            {onPageSizeChange ? (
              <TableMenu pageSize={pageSize} onPageSizeChange={onPageSizeChange} />
            ) : (
              <MoreHorizontal size={ICON_SIZE - 2} strokeWidth={STROKE_WIDTH} />
            )}
          </div>
        </th>
      </tr>
    </thead>
  );
}
