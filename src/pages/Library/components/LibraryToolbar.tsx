import {
  CopyCheck, FolderOpen, FolderSearch, LayoutGrid, LayoutList, List, ListChecks, ListX, PanelLeft, PanelLeftClose,
  PanelRight, PanelRightClose, RefreshCw, SquareSplitHorizontal, Usb,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import MoreMenu, { type MoreMenuAction } from "../../../components/ui/MoreMenu";
import { useTranslation, type TranslationKey } from "../../../i18n";
import type { GridDensity, LibraryViewMode } from "./BookGrid";
import { SearchInput } from "./FilterBar";

interface LibraryToolbarProps {
  /** Left out where the page has its own search. */
  search?: { value: string; onChange: (value: string) => void; inputRef: RefObject<HTMLInputElement | null> };
  usb: boolean;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  /** Left out where there is nothing to show details of. */
  details?: { open: boolean; onToggle: () => void };
  /** Opens the library folder, or scans USB devices in the USB section. */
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

// eslint-disable-next-line react-refresh/only-export-components -- shared with LibraryBackgroundMenu
export const VIEW_MODES: Array<{ mode: LibraryViewMode; label: TranslationKey; Icon: typeof List }> = [
  { mode: "grid", label: "library:page.viewGrid", Icon: LayoutGrid },
  { mode: "tiles", label: "library:page.viewTiles", Icon: LayoutList },
  { mode: "list", label: "library:page.viewList", Icon: List },
];
// eslint-disable-next-line react-refresh/only-export-components -- shared with LibraryBackgroundMenu
export const DENSITIES: Array<[GridDensity, string]> = [["compact", "P"], ["comfortable", "M"], ["large", "G"]];

const BUTTON = "flex h-9 w-9 flex-none cursor-pointer items-center justify-center rounded-sm text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";
const GROUP = "flex h-9 flex-none items-center rounded-sm border border-border bg-surface p-0.5";
/** What the search never gives away, with the buttons that are always there. */
const RESERVED_PX = 220 + 3 * 40;

function IconButton({ label, onClick, pressed, children }: { label: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={pressed} className={BUTTON}>
      {children}
    </button>
  );
}

function Segment({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`flex h-full w-8 cursor-pointer items-center justify-center rounded-sm text-xs transition-colors ${active ? "bg-border-strong text-foreground" : "text-foreground-subtle hover:text-foreground"}`}
    >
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

  const densityLabel = (label: string) => t("library:page.densitySize", { label });
  // The first ones keep their place the longest.
  const groups: Array<{ id: string; width: number; inline: ReactNode; menu: MoreMenuAction[] }> = [
    {
      id: "view", width: 110,
      inline: (
        <div key="view" className={GROUP} role="group">
          {VIEW_MODES.map(({ mode, label, Icon }) => <Segment key={mode} label={t(label)} active={viewMode === mode} onClick={() => props.onViewModeChange(mode)}><Icon size={15} /></Segment>)}
        </div>
      ),
      menu: VIEW_MODES.map(({ mode, label, Icon }) => ({ id: mode, title: t(label), icon: <Icon size={14} />, checked: viewMode === mode, onClick: () => props.onViewModeChange(mode) })),
    },
    {
      id: "density", width: 110,
      inline: (
        <div key="density" className={GROUP} role="group">
          {DENSITIES.map(([density, label]) => <Segment key={density} label={densityLabel(label)} active={gridDensity === density} onClick={() => props.onGridDensityChange(density)}>{label}</Segment>)}
        </div>
      ),
      menu: DENSITIES.map(([density, label]) => ({ id: density, title: densityLabel(label), icon: <span className="block w-3.5 text-center">{label}</span>, checked: gridDensity === density, onClick: () => props.onGridDensityChange(density) })),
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
      inline: <IconButton key="scan" label={t("library:page.scanUsb")} onClick={props.onOpenFolder}><Usb size={16} /></IconButton>,
      menu: [{ id: "scan", title: t("library:page.scanUsb"), icon: <Usb size={14} />, onClick: props.onOpenFolder }],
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
