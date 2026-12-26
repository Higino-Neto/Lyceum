import { ListChecks, MoreHorizontal, X } from "lucide-react";
import { useTranslation } from "../../../i18n";

interface SelectionBadgeProps {
  /** Selected files. */
  count: number;
  onSelectAll: () => void;
  /** Opens the menu of the selection under the button. */
  onOpenMenu: (x: number, y: number) => void;
  onClear: () => void;
}

const BUTTON = "flex h-8 w-8 cursor-pointer items-center justify-center text-primary hover:bg-primary/15";

/** How many files are selected. What can be done with them is in the menu of the right button. */
export default function SelectionBadge({ count, onSelectAll, onOpenMenu, onClear }: SelectionBadgeProps) {
  const { t } = useTranslation();
  return (
    <div role="toolbar" aria-label={t("library:page.selectedFiles", { count })} className="flex h-8 items-center overflow-hidden rounded-sm bg-primary-muted">
      <span className="whitespace-nowrap pl-2.5 pr-1.5 text-xs font-medium tabular-nums text-primary" aria-live="polite">
        {t("library:page.selectedFiles", { count })}
      </span>
      <button type="button" onClick={onSelectAll} title={`${t("library:page.selectAll")} (Ctrl+A)`} aria-label={t("library:page.selectAll")} className={BUTTON}>
        <ListChecks size={15} />
      </button>
      <button
        type="button"
        aria-haspopup="menu"
        title={t("library:menu.label")}
        aria-label={t("library:menu.label")}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          onOpenMenu(box.left, box.bottom + 4);
        }}
        className={BUTTON}
      >
        <MoreHorizontal size={15} />
      </button>
      <button type="button" onClick={onClear} title={`${t("library:page.exitSelection")} (Esc)`} aria-label={t("library:page.exitSelection")} className={BUTTON}>
        <X size={15} />
      </button>
    </div>
  );
}
