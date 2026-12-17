import { useMemo, useEffect } from "react";
import useGetReadings from "../../../../hooks/useGetReadings";
import TableReading from "../../../../types/TableReading";
import { TableSkeleton } from "../../../../components/skeletons";
import { Trash2, Pencil } from "lucide-react";
import { useTranslation } from "../../../../i18n";

const formatDate = (dateString: string) => {
  const [year, month, day] = dateString.split("-");
  return `${day}/${month}/${year}`;
};

interface ReadingTableBodyProps {
  onlyTable?: boolean;
  onEdit?: (reading: TableReading) => void;
  onDelete?: (reading: TableReading) => void;
  currentPage?: number;
  itemsPerPage?: number;
  onTotalPagesChange?: (total: number) => void;
  selected?: ReadonlySet<string>;
  onToggleSelected?: (id: string) => void;
  onPageIdsChange?: (ids: string[]) => void;
}

export default function ReadingTableBody({ onlyTable = false, onEdit, onDelete, currentPage = 1, itemsPerPage = 10, onTotalPagesChange, selected, onToggleSelected, onPageIdsChange }: ReadingTableBodyProps) {
  const { t } = useTranslation();
  const { data: readings, isLoading } = useGetReadings();

  const sortedReadings = useMemo(() => {
    if (!readings) return [];
    return [...readings].sort((a, b) => {
      const dateA = a.reading_date;
      const dateB = b.reading_date;
      if (dateA !== dateB) {
        return dateB.localeCompare(dateA);
      }
      const createdA = a.created_at || "";
      const createdB = b.created_at || "";
      return createdB.localeCompare(createdA);
    });
  }, [readings]);

  useEffect(() => {
    onTotalPagesChange?.(sortedReadings.length);
  }, [sortedReadings.length, onTotalPagesChange]);

  const paginatedReadings = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return sortedReadings.slice(start, start + itemsPerPage);
  }, [sortedReadings, currentPage, itemsPerPage]);

  const pageIds = paginatedReadings.map((reading) => reading.id).join(",");
  useEffect(() => {
    onPageIdsChange?.(pageIds ? pageIds.split(",") : []);
  }, [pageIds, onPageIdsChange]);

  if (isLoading) {
    return onlyTable ? <TableSkeleton rows={5} /> : null;
  }

  if (onlyTable) {
    return (
      <tbody>
        {paginatedReadings.map((reading: TableReading) => (
          <tr
            key={reading.id}
            onContextMenu={onToggleSelected ? (event) => {
              // Right-click anywhere on the row selects it (like the library).
              event.preventDefault();
              onToggleSelected(reading.id);
            } : undefined}
            onClick={onToggleSelected && selected && selected.size > 0 ? (event) => {
              // Selection mode: a plain click selects too, except on the row's own controls.
              if ((event.target as HTMLElement).closest("button, input")) return;
              onToggleSelected(reading.id);
            } : undefined}
            className={`group border-t border-border transition hover:bg-surface-muted/40 ${selected && selected.size > 0 ? "cursor-pointer select-none" : ""} ${selected?.has(reading.id) ? "bg-primary-muted/40" : ""}`}
          >
            {onToggleSelected && (
              <td className="w-10 px-4 py-3">
                <input
                  type="checkbox"
                  className={`h-4 w-4 cursor-pointer accent-primary transition-opacity focus-visible:opacity-100 ${selected && selected.size > 0 ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                  checked={selected?.has(reading.id) ?? false}
                  onChange={() => onToggleSelected(reading.id)}
                  aria-label={t("dashboard:table.selectRow", { book: reading.source_name })}
                />
              </td>
            )}
            <td className="px-4 py-3">{reading.source_name}</td>
            <td className="px-4 py-3">{reading.pages}</td>
            <td className="px-4 py-3">
              {t("common:units.minuteShort", { count: reading.reading_time })}
            </td>
            <td className="px-4 py-3">
              {formatDate(reading.reading_date.toString())}
            </td>
            <td className="px-4 py-3 text-right">
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => onEdit?.(reading)}
                  className="text-foreground-subtle hover:text-foreground transition cursor-pointer p-1"
                  title={t("dashboard:actions.editReading")}
                >
                  <Pencil size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete?.(reading)}
                  className="text-foreground-subtle hover:text-destructive transition cursor-pointer p-1"
                  title={t("dashboard:actions.removeReading")}
                >
                  <Trash2 size={18} />
                </button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    );
  }

  return null;
}
