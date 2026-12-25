import {
  CheckSquare,
  GitMerge,
  LayoutGrid,
  Pencil,
  RefreshCw,
  Send,
  Shuffle,
  Smartphone,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "../../../i18n";
import Select from "../../../components/ui/Select";
import { LIBRARY_STATUS_SELECT_OPTIONS } from "../../../lib/readingStatus";
import type { ReadingStatus } from "../../../types/LibraryTypes";

interface SelectionToolbarProps {
  count: number;
  /** USB books are read-only: only convert, thumbnails and remove apply. */
  readOnly: boolean;
  busy: boolean;
  /** Some selected file belongs to a merged book. */
  canSeparate: boolean;
  sendingToDevices: boolean;
  onSetStatus: (status: ReadingStatus) => void;
  onSelectAll: () => void;
  onEditMetadata: () => void;
  onConvert: () => void;
  onSendToKindle: () => void;
  onSendToDevices: () => void;
  onMerge: () => void;
  onSeparate: () => void;
  onRegenerateThumbnails: () => void;
  onRemove: () => void;
  onClear: () => void;
}

const actionClass =
  "flex cursor-pointer items-center gap-2 rounded-sm bg-surface-muted px-3 py-2 text-xs text-foreground hover:bg-border-strong disabled:cursor-not-allowed disabled:opacity-50";

function ActionButton({
  icon,
  label,
  onClick,
  disabled,
  title,
  className = actionClass,
}: {
  icon: ReactNode;
  label: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className={className}>
      {icon}
      {label}
    </button>
  );
}

/** Bulk actions shown while books are selected. */
export default function SelectionToolbar({
  count,
  readOnly,
  busy,
  canSeparate,
  sendingToDevices,
  onSetStatus,
  onSelectAll,
  onEditMetadata,
  onConvert,
  onSendToKindle,
  onSendToDevices,
  onMerge,
  onSeparate,
  onRegenerateThumbnails,
  onRemove,
  onClear,
}: SelectionToolbarProps) {
  const { t } = useTranslation();

  return (
    <div
      role="toolbar"
      aria-label={t("library:page.selectedFiles", { count })}
      className="lyceum-selection-toolbar sticky top-0 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-sm border border-border bg-overlay p-2.5 shadow-xl"
    >
      <div className="flex items-center gap-2 text-sm text-foreground" aria-live="polite">
        <CheckSquare size={16} className="text-primary" aria-hidden />
        {t("library:page.selectedFiles", { count })}
      </div>

      {!readOnly && (
        <div className="flex items-center gap-2 rounded-sm border border-border bg-surface px-2 py-0.5">
          <span className="whitespace-nowrap text-xs text-foreground-subtle">
            {t("library:sections.readingStatus")}
          </span>
          <Select
            value={undefined}
            onChange={(value) => onSetStatus(value as ReadingStatus)}
            disabled={busy}
            items={LIBRARY_STATUS_SELECT_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.labelKey),
            }))}
            placeholder={t("library:page.setStatus")}
            ariaLabel={t("library:page.setStatus")}
          />
        </div>
      )}

      <ActionButton
        icon={<LayoutGrid size={14} />}
        label={t("library:page.selectAll")}
        onClick={onSelectAll}
        className="flex cursor-pointer items-center gap-2 rounded-sm border border-border bg-surface-muted px-3 py-2 text-xs text-foreground"
      />
      <ActionButton
        icon={<Shuffle size={14} />}
        label={t("library:page.convert")}
        onClick={onConvert}
        className="flex cursor-pointer items-center gap-2 rounded-sm bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
      />
      {!readOnly && (
        <>
          <ActionButton icon={<Pencil size={14} />} label={t("library:page.metadata")} title={t("library:metadata.title")} onClick={onEditMetadata} disabled={busy} />
          <ActionButton icon={<Send size={14} />} label="Kindle" onClick={onSendToKindle} />
          <ActionButton
            icon={<Smartphone size={14} />}
            label={t("sync:send.short")}
            title={t("sync:send.button")}
            onClick={onSendToDevices}
            disabled={sendingToDevices}
          />
          <ActionButton
            icon={<GitMerge size={14} />}
            label={t("library:page.merge")}
            onClick={onMerge}
            disabled={busy || count < 2}
          />
          {canSeparate && (
            <ActionButton
              icon={<Unlink size={14} />}
              label={t("library:page.separate")}
              title={t("library:page.separateHint")}
              onClick={onSeparate}
              disabled={busy}
            />
          )}
        </>
      )}
      <ActionButton
        icon={<RefreshCw size={14} className={busy ? "animate-spin" : ""} />}
        label={t("library:page.thumbnails")}
        onClick={onRegenerateThumbnails}
        disabled={busy}
      />
      <ActionButton
        icon={<Trash2 size={14} />}
        label={t("common:actions.remove")}
        onClick={onRemove}
        disabled={busy}
        className="flex cursor-pointer items-center gap-2 rounded-sm bg-destructive-muted px-3 py-2 text-xs text-destructive hover:bg-destructive-muted disabled:opacity-50"
      />
      <button
        type="button"
        onClick={onClear}
        className="ml-auto cursor-pointer rounded-sm p-2 text-foreground-subtle hover:bg-surface-muted hover:text-foreground"
        title={t("library:page.exitSelection")}
        aria-label={t("library:page.exitSelection")}
      >
        <X size={16} />
      </button>
    </div>
  );
}
