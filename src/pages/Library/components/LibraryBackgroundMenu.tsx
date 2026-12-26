import { ArrowDownUp, ClipboardPaste, FilePlus2, FolderOpen, FolderPlus, LayoutGrid, ListChecks, PanelRight, RefreshCw } from "lucide-react";
import ContextMenu, { type ContextMenuEntry } from "../../../components/ui/ContextMenu";
import { SORT_LABELS, SORT_MENU, type SortOption } from "../../../features/library/model/filterOptions";
import { useTranslation } from "../../../i18n";
import type { GridDensity, LibraryViewMode } from "./BookGrid";
import { DENSITIES, VIEW_MODES } from "./viewOptions";

interface LibraryBackgroundMenuProps {
  at: { x: number; y: number };
  viewMode: LibraryViewMode;
  onViewModeChange: (mode: LibraryViewMode) => void;
  gridDensity: GridDensity;
  onGridDensityChange: (density: GridDensity) => void;
  sort: SortOption;
  onSortChange: (sort: SortOption) => void;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  onRefresh: () => void;
  /** Left out when there is nothing to paste. */
  onPaste?: () => void;
  onSelectAll: () => void;
  /** Left out where nothing can be added. */
  folder?: { onNewFolder: () => void; onAddBooks: () => void; onOpen: () => void };
  onClose: () => void;
}

const SIZE = 14;

/** Menu of the right button on an empty spot: what concerns the folder, and not a book. */
export default function LibraryBackgroundMenu({ at, folder, onPaste, ...props }: LibraryBackgroundMenuProps) {
  const { t } = useTranslation();
  const entries: ContextMenuEntry[] = [
    {
      id: "view", label: t("common:actions.view"), icon: <LayoutGrid size={SIZE} />,
      items: [
        ...VIEW_MODES.map(({ mode, label, Icon }) => ({ id: mode, label: t(label), icon: <Icon size={SIZE} />, checked: props.viewMode === mode, onSelect: () => props.onViewModeChange(mode) })),
        "separator",
        ...DENSITIES.map((density) => ({ id: density, label: t("library:page.densitySize", { label: t(`library:page.sizes.${density}`) }), checked: props.gridDensity === density, onSelect: () => props.onGridDensityChange(density) })),
      ],
    },
    { id: "sort", label: t("library:filters.sortTitle"), icon: <ArrowDownUp size={SIZE} />, items: SORT_MENU.map((option) => ({ id: option, label: t(SORT_LABELS[option]), checked: option === props.sort, onSelect: () => props.onSortChange(option) })) },
    { id: "refresh", label: t("common:actions.refresh"), icon: <RefreshCw size={SIZE} />, keys: "F5", onSelect: props.onRefresh },
    "separator",
    ...(folder ? [
      { id: "paste", label: t("library:details.paste"), icon: <ClipboardPaste size={SIZE} />, keys: "Ctrl+V", disabled: !onPaste, onSelect: onPaste },
      { id: "new", label: t("library:menu.newFolder"), icon: <FolderPlus size={SIZE} />, keys: "Ctrl+Shift+N", onSelect: folder.onNewFolder },
      { id: "add", label: t("library:folders.addBook"), icon: <FilePlus2 size={SIZE} />, onSelect: folder.onAddBooks },
      "separator" as const,
    ] : []),
    { id: "all", label: t("common:actions.selectAll"), icon: <ListChecks size={SIZE} />, keys: "Ctrl+A", onSelect: props.onSelectAll },
    ...(folder ? [{ id: "open", label: t("library:detail.openFolder"), icon: <FolderOpen size={SIZE} />, onSelect: folder.onOpen }] : []),
    { id: "details", label: t("library:details.show"), icon: <PanelRight size={SIZE} />, keys: "Alt+P", checked: props.detailsOpen, onSelect: props.onToggleDetails },
  ];
  return <ContextMenu key={`${at.x}:${at.y}`} x={at.x} y={at.y} label={t("library:folderTree.moreActions")} entries={entries} onClose={props.onClose} />;
}
