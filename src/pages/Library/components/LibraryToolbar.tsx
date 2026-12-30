import {
  CopyCheck, FolderOpen, FolderSearch, ListChecks, ListX, PanelLeft, PanelLeftClose,
  PanelRight, PanelRightClose, RefreshCw, SquareSplitHorizontal,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import MoreMenu, { type MoreMenuAction } from "../../../components/ui/MoreMenu";
import { useTranslation } from "../../../i18n";
import type { GridDensity, LibraryViewMode } from "./BookGrid";
import { DENSITIES, VIEW_MODES, nextIn } from "./viewOptions";
import { SearchInput } from "./FilterBar";

interface LibraryToolbarProps {
  /** Left out where the page has its own search. */
  search?: { value: string; onChange: (value: string) => void; inputRef: RefObject<HTMLInputElement | null> };
  usb: boolean;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  /** Left out where there is nothing to show details of. */
  details?: { open: boolean; onToggle: () => void };
  /** Opens the library folder, or looks at the devices again. */
  onOpenFolder: () => void;
  viewMode: LibraryViewMode;
  onViewModeChange: (mode: LibraryViewMode) => void;
  gridDensity: GridDensity;
  onGridDensityChange: (density: GridDensity) => void;
  onFindDuplicates: () => void;
  /** Looks for folders with books on this computer; left out when unavailable. */
  onFindFolders?: () => void;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  /** Left out when nothing is selected. */
  onSelectNone?: () => void;
  regeneratingThumbnails: boolean;
  onRegenerateThumbnails: () => void;
}

const BUTTON = "flex h-9 w-9 flex-none cursor-pointer items-center justify-center rounded-sm text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";
/** What the search never gives away, with the buttons that are always there. */
const RESERVED_PX = 220 + 3 * 40;

function IconButton({ label, onClick, pressed, children }: { label: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={pressed} className={BUTTON}>
      {children}
    </button>
  );
}

/** One line over the books: search and the ways to see them. What has no room goes to "⋯". */
export default function LibraryToolbar(props: LibraryToolbarProps) {
  const { t } = useTranslation();
  const { search, usb, showSidebar, details, viewMode, gridDensity, onFindFolders, regeneratingThumbnails } = props;
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const view = VIEW_MODES.find(({ mode }) => mode === viewMode) ?? VIEW_MODES[0]!;
  const sizeLabel = (density: GridDensity) => t("library:page.densitySize", { label: t(`library:page.sizes.${density}`) });
  // The first ones keep their place the longest.
  const groups: Array<{ id: string; width: number; inline: ReactNode; menu: MoreMenuAction[] }> = [
    {
      id: "view", width: 44,
      inline: (
        <IconButton key="view" label={t("library:page.viewAs", { view: t(view.label) })} onClick={() => props.onViewModeChange(nextIn(VIEW_MODES, view).mode)}>
          <view.Icon size={17} />
        </IconButton>
      ),
      menu: VIEW_MODES.map(({ mode, label, Icon }) => ({ id: mode, title: t(label), icon: <Icon size={14} />, checked: viewMode === mode, onClick: () => props.onViewModeChange(mode) })),
    },
    {
      id: "density", width: 44,
      inline: (
        <IconButton key="density" label={sizeLabel(gridDensity)} onClick={() => props.onGridDensityChange(nextIn(DENSITIES, gridDensity))}>
          <span className="text-sm font-medium">{t(`library:page.sizes.${gridDensity}`)}</span>
        </IconButton>
      ),
      menu: DENSITIES.map((density) => ({ id: density, title: sizeLabel(density), icon: <span className="block w-3.5 text-center">{t(`library:page.sizes.${density}`)}</span>, checked: gridDensity === density, onClick: () => props.onGridDensityChange(density) })),
    },
    ...(usb ? [] : [{
      id: "duplicates", width: 40,
      inline: <IconButton key="duplicates" label={t("library:duplicates.open")} onClick={props.onFindDuplicates}><CopyCheck size={16} /></IconButton>,
      menu: [{ id: "duplicates", title: t("library:duplicates.open"), icon: <CopyCheck size={14} />, onClick: props.onFindDuplicates }],
    }]),
    ...(usb || !onFindFolders ? [] : [{
      id: "folders", width: 40,
      inline: <IconButton key="folders" label={t("library:smartSearch.open")} onClick={onFindFolders}><FolderSearch size={16} /></IconButton>,
      menu: [{ id: "folders", title: t("library:smartSearch.open"), icon: <FolderSearch size={14} />, onClick: onFindFolders }],
    }]),
    ...(usb ? [{
      id: "scan", width: 40,
      inline: <IconButton key="scan" label={t("library:kindle.refreshDevices")} onClick={props.onOpenFolder}><RefreshCw size={16} /></IconButton>,
      menu: [{ id: "scan", title: t("library:kindle.refreshDevices"), icon: <RefreshCw size={14} />, onClick: props.onOpenFolder }],
    }] : []),
  ];
  let room = width === 0 ? Number.MAX_SAFE_INTEGER : width - RESERVED_PX;
  let fits = true;
  const inline: ReactNode[] = [];
  const moved: MoreMenuAction[] = [];
  for (const group of groups) {
    fits = fits && group.width <= room;
    if (fits) {
      room -= group.width;
      inline.push(group.inline);
    } else moved.push(...group.menu);
  }

  return (
    <header ref={ref} className="flex h-14 flex-shrink-0 items-center gap-2 border-b border-border px-2 sm:px-3">
      <IconButton label={showSidebar ? t("library:page.hideFoldersPanel") : t("library:page.showFoldersPanel")} onClick={props.onToggleSidebar} pressed={showSidebar}>
        {showSidebar ? <PanelLeftClose size={17} /> : <PanelLeft size={17} />}
      </IconButton>
      {search ? <SearchInput value={search.value} onChange={search.onChange} inputRef={search.inputRef} /> : <div className="flex-1" />}
      {inline}
      {details && (
        <IconButton label={`${t(details.open ? "library:page.closeDetails" : "library:details.show")} (Alt+P)`} onClick={details.onToggle} pressed={details.open}>
          {details.open ? <PanelRightClose size={17} /> : <PanelRight size={17} />}
        </IconButton>
      )}
      <MoreMenu
        label={t("library:folderTree.moreActions")}
        buttonClassName={BUTTON}
        iconSize={17}
        actions={[
          ...moved,
          { id: "all", title: `${t("common:actions.selectAll")} (Ctrl+A)`, icon: <ListChecks size={14} />, onClick: props.onSelectAll },
          { id: "invert", title: t("library:details.invert"), icon: <SquareSplitHorizontal size={14} />, onClick: props.onInvertSelection },
          ...(props.onSelectNone ? [{ id: "none", title: `${t("library:details.selectNone")} (Esc)`, icon: <ListX size={14} />, onClick: props.onSelectNone }] : []),
          ...(usb ? [] : [{ id: "open-folder", title: t("library:page.openLibraryFolder"), icon: <FolderOpen size={14} />, onClick: props.onOpenFolder }]),
          { id: "thumbnails", title: t("library:page.regenerateAllThumbnails"), icon: <RefreshCw size={14} className={regeneratingThumbnails ? "animate-spin" : ""} />, onClick: props.onRegenerateThumbnails, disabled: regeneratingThumbnails },
        ]}
      />
    </header>
  );
}
