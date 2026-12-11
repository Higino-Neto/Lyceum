import { BookMarked, FileText, Clock, Calendar, MoreHorizontal } from "lucide-react";
import { useTranslation } from "../../../../i18n";

const ICON_SIZE = 16;
const STROKE_WIDTH = 1.5;

interface ReadingTableHeaderProps {
  /** "all" when every row on the page is selected, "some" when only part. */
  selection?: "none" | "some" | "all";
  onToggleAll?: () => void;
}

export default function ReadingTableHeader({ selection, onToggleAll }: ReadingTableHeaderProps = {}) {
  const { t } = useTranslation();

  return (
    <thead className="bg-surface-muted text-foreground-muted uppercase text-xs tracking-wider">
      <tr>
        {onToggleAll && (
          <th className="w-10 px-4 py-3">
            <input
              type="checkbox"
              className="h-4 w-4 cursor-pointer accent-primary"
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
            <MoreHorizontal size={ICON_SIZE - 2} strokeWidth={STROKE_WIDTH} />
          </div>
        </th>
      </tr>
    </thead>
  );
}
