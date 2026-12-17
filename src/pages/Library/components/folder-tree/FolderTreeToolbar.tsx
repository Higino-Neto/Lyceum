import {
  ChevronsDown,
  ChevronsRight,
  FilePlus,
  FolderOpen,
  FolderPlus,
  RefreshCw,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import MoreMenu, { type MoreMenuAction } from "../../../../components/ui/MoreMenu";
import { useTranslation } from "../../../../i18n";

const ICON_BUTTON_CLASS =
  "flex-none cursor-pointer rounded-sm p-1.5 text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

/** Icon button footprint (26px button + 4px gap). */
const ACTION_SLOT_PX = 30;
/** Folder icon + gap, always visible. */
const LABEL_ICON_PX = 26;
/** Room the "FOLDERS" caption needs before it starts to truncate. */
const LABEL_TEXT_PX = 72;

/**
 * Number of actions that fit inline; the rest go to an overflow menu. When
 * everything does not fit, one slot is reserved for the "more" button.
 */
function visibleActionCount(width: number, actionCount: number, withLabelText: boolean): number {
  if (width <= 0) return actionCount;
  const available = width - LABEL_ICON_PX - (withLabelText ? LABEL_TEXT_PX : 0);
  const slots = Math.max(0, Math.floor(available / ACTION_SLOT_PX));
  if (slots >= actionCount) return actionCount;
  return Math.max(0, slots - 1);
}

export default function FolderTreeToolbar({
  allExpanded,
  syncing,
  canAddSource,
  canImport,
  onCreateRoot,
  onImportRoot,
  onAddSource,
  onToggleExpandAll,
  onResync,
}: {
  allExpanded: boolean;
  syncing: boolean;
  canAddSource: boolean;
  canImport: boolean;
  onCreateRoot: () => void;
  onImportRoot: () => void;
  onAddSource: () => void;
  onToggleExpandAll: () => void;
  onResync: () => void;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Ordered by importance: the first ones stay inline the longest.
  const actions: MoreMenuAction[] = [
    { id: "create", title: t("library:folderTree.create"), icon: <FolderPlus size={14} />, onClick: onCreateRoot },
    {
      id: "sync",
      title: syncing ? t("library:folderTree.syncing") : t("library:folderTree.sync"),
      icon: <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />,
      onClick: onResync,
      disabled: syncing,
    },
    {
      id: "expand",
      title: allExpanded ? t("library:folderTree.collapseAll") : t("library:folderTree.expandAll"),
      icon: allExpanded ? <ChevronsDown size={14} /> : <ChevronsRight size={14} />,
      onClick: onToggleExpandAll,
    },
    ...(canImport ? [{ id: "import", title: t("library:folderTree.addBook"), icon: <FilePlus size={14} />, onClick: onImportRoot }] : []),
    ...(canAddSource ? [{ id: "source", title: t("library:folderTree.addSourceFolder"), icon: <FolderOpen size={14} />, onClick: onAddSource }] : []),
  ];

  const fitsWithLabel = visibleActionCount(width, actions.length, true) === actions.length;
  const showLabelText = fitsWithLabel || width === 0 || width > LABEL_ICON_PX + LABEL_TEXT_PX + ACTION_SLOT_PX * 3;
  const inlineCount = visibleActionCount(width, actions.length, showLabelText);
  const inline = actions.slice(0, inlineCount);
  const overflow = actions.slice(inlineCount);

  return (
    <div ref={containerRef} className="flex min-w-0 items-center justify-between gap-1">
      <div className="flex min-w-0 items-center gap-2" title={t("library:folderTree.title")}>
        <FolderOpen size={16} className="flex-none text-foreground-subtle" />
        {showLabelText && (
          <span className="truncate text-xs font-medium uppercase tracking-wider text-foreground-muted">
            {t("library:folderTree.title")}
          </span>
        )}
      </div>
      <div className="flex flex-none items-center gap-1">
        {inline.map((action) => (
          <IconButton key={action.id} title={action.title} onClick={action.onClick} disabled={action.disabled}>
            {action.icon}
          </IconButton>
        ))}
        {overflow.length > 0 && <MoreMenu actions={overflow} label={t("library:folderTree.moreActions")} buttonClassName={ICON_BUTTON_CLASS} />}
      </div>
    </div>
  );
}

function IconButton({ title, onClick, disabled, children }: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={ICON_BUTTON_CLASS} title={title} aria-label={title}>
      {children}
    </button>
  );
}
