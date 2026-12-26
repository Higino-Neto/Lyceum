import { useState, useEffect, useCallback } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import ReadingTableBody from "./ReadingTableBody";
import ReadingTableHeader, { PAGE_SIZE_OPTIONS } from "./ReadingTableHeader";
import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import TablePagination from "./TablePagination";
import TableReading from "../../../../types/TableReading";
import { deleteReadingEntry } from "../../../../api/database";
import toast from "react-hot-toast";
import ConfirmDialog from "../../../../components/ConfirmDialog";
import EditReadingDialog from "../../../../components/EditReadingDialog";
import { ListChecks, NotebookPen } from "lucide-react";
import EmptyPrompt from "../../../../components/ui/EmptyPrompt";
import useGetReadings from "../../../../hooks/useGetReadings";
import { goToRegisterReading } from "../../registerFocus";
import { useTranslation } from "../../../../i18n";


export default function ReadingTable() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: readings } = useGetReadings();
  const [currentPage, setCurrentPage] = useState(1);
  const [storedPageSize, setPageSize] = useLocalStorage<number>("reading-table-page-size", 10);
  const ITEMS_PER_PAGE = (PAGE_SIZE_OPTIONS as readonly number[]).includes(storedPageSize) ? storedPageSize : 10;
  const [totalItems, setTotalItems] = useState(0);
  const [deleteReading, setDeleteReading] = useState<TableReading | null>(null);
  const [editReading, setEditReading] = useState<TableReading | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [pageIds, setPageIds] = useState<string[]>([]);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const onPageIdsChange = useCallback((ids: string[]) => setPageIds(ids), []);
  const toggleSelected = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const selectedOnPage = pageIds.filter((id) => selected.has(id)).length;
  const pageSelection = selectedOnPage === 0 ? "none" : selectedOnPage === pageIds.length ? "all" : "some";
  const toggleAll = () => setSelected((current) => {
    const next = new Set(current);
    if (pageSelection === "all") for (const id of pageIds) next.delete(id);
    else for (const id of pageIds) next.add(id);
    return next;
  });

  useEffect(() => {
    queryClient.fetchQuery({ queryKey: ["readings"] }).then((data) => {
      if (Array.isArray(data)) {
        setTotalItems(data.length);
      }
    });
  }, [queryClient]);

  const handleTotalPagesChange = (total: number) => {
    setTotalItems(total);
    const totalPages = Math.ceil(total / ITEMS_PER_PAGE);
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(totalPages);
    }
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteReadingEntry(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["readings"] });
      toast.success(t("dashboard:toasts.readingRemoved"));
      setDeleteReading(null);
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const bulkDelete = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => deleteReadingEntry(id)));
      const failed = results.filter((result) => result.status === "rejected").length;
      if (failed) throw new Error(t("dashboard:toasts.readingsRemoveFailed", { count: failed }));
      return ids.length;
    },
    onSuccess: (count) => {
      toast.success(t("dashboard:toasts.readingsRemoved", { count }));
    },
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["readings"] });
      setSelected(new Set());
      setConfirmBulk(false);
    },
  });

  if (readings && readings.length === 0) {
    return (
      <EmptyPrompt
        icon={<ListChecks size={18} />}
        title={t("dashboard:empty.tableTitle")}
        description={t("dashboard:empty.tableText")}
        action={{ label: t("dashboard:empty.chartsAction"), icon: <NotebookPen size={14} />, onClick: goToRegisterReading }}
      />
    );
  }

  return (
    <>
      {selected.size > 0 && (
        <div className="mb-2 flex items-center justify-between gap-3 rounded-sm border border-border bg-surface-muted px-3 py-2 text-sm">
          <span className="text-foreground">{t("dashboard:table.selectedCount", { count: selected.size })}</span>
          <div className="flex items-center gap-2">
            <button type="button" className="cursor-pointer rounded-sm px-3 py-1 text-foreground-muted hover:text-foreground" onClick={() => setSelected(new Set())}>
              {t("dashboard:table.clearSelection")}
            </button>
            <button type="button" className="cursor-pointer rounded-sm bg-destructive px-3 py-1 font-medium text-destructive-foreground disabled:opacity-60" disabled={bulkDelete.isPending} onClick={() => setConfirmBulk(true)}>
              {t("dashboard:table.deleteSelected", { count: selected.size })}
            </button>
          </div>
        </div>
      )}
      <div className="overflow-hidden rounded-sm border border-border">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <ReadingTableHeader
            selection={pageSelection}
            onToggleAll={toggleAll}
            pageSize={ITEMS_PER_PAGE}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
          <ReadingTableBody 
            onlyTable 
            onEdit={setEditReading} 
            onDelete={setDeleteReading}
            selected={selected}
            onToggleSelected={toggleSelected}
            onPageIdsChange={onPageIdsChange}
            currentPage={currentPage}
            itemsPerPage={ITEMS_PER_PAGE}
            onTotalPagesChange={handleTotalPagesChange}
          />
        </table>
        </div>
        <TablePagination
          currentPage={currentPage}
          totalItems={totalItems}
          itemsPerPage={ITEMS_PER_PAGE}
          onPageChange={setCurrentPage}
        />
      </div>
      <ReadingTableBody onEdit={setEditReading} onDelete={setDeleteReading} />

      <ConfirmDialog
        isOpen={!!deleteReading}
        title={t("dashboard:table.deleteTitle")}
        message={t("dashboard:table.deleteMessage", {
          book: deleteReading?.source_name ?? "",
        })}
        confirmLabel={t("dashboard:table.deleteConfirm")}
        onConfirm={() => deleteReading && deleteMutation.mutate(deleteReading.id)}
        onCancel={() => setDeleteReading(null)}
        isDanger
      />

      <ConfirmDialog
        isOpen={confirmBulk}
        title={t("dashboard:table.deleteSelectedTitle", { count: selected.size })}
        message={t("dashboard:table.deleteSelectedMessage", { count: selected.size })}
        confirmLabel={t("dashboard:table.deleteConfirm")}
        onConfirm={() => bulkDelete.mutate([...selected])}
        onCancel={() => setConfirmBulk(false)}
        isDanger
      />

      <EditReadingDialog
        isOpen={!!editReading}
        reading={editReading}
        onClose={() => setEditReading(null)}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["readings"] });
          toast.success(t("dashboard:toasts.readingUpdated"));
        }}
      />
    </>
  );
}