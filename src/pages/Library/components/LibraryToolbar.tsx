import {
  BookOpen,
  CopyCheck,
  FolderOpen,
  LayoutGrid,
  List,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  Usb,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "../../../i18n";
import type { LibrarySection } from "../../../types/LibraryTypes";
import type { GridDensity } from "./BookGrid";
import SectionTabs from "./SectionTabs";

interface LibraryToolbarProps {
  activeSection: LibrarySection;
  onSectionChange: (section: LibrarySection) => void;
  counts: { synced: number; unsynced: number; usb: number };
  showSidebar: boolean;
  onToggleSidebar: () => void;
  /** Opens the library folder, or scans USB devices in the USB section. */
  onOpenFolder: () => void;
  viewMode: "grid" | "list";
  onViewModeChange: (mode: "grid" | "list") => void;
  gridDensity: GridDensity;
  onGridDensityChange: (density: GridDensity) => void;
  /** Hides the density switch on narrow windows. */
  compact: boolean;
  onFindDuplicates: () => void;
  regeneratingThumbnails: boolean;
  onRegenerateThumbnails: () => void;
}

const DENSITIES: [GridDensity, string][] = [
  ["compact", "P"],
  ["comfortable", "M"],
  ["large", "G"],
];

function ToolbarIconButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border border-border bg-surface text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function SegmentButton({
  label,
  active,
  onClick,
  children,
  className = "p-1.5",
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`cursor-pointer rounded-sm transition-colors ${className} ${
        active ? "bg-border-strong text-foreground" : "text-foreground-subtle hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

/** Library page header: title, sections and view controls. */
export default function LibraryToolbar({
  activeSection,
  onSectionChange,
  counts,
  showSidebar,
  onToggleSidebar,
  onOpenFolder,
  viewMode,
  onViewModeChange,
  gridDensity,
  onGridDensityChange,
  compact,
  onFindDuplicates,
  regeneratingThumbnails,
  onRegenerateThumbnails,
}: LibraryToolbarProps) {
  const { t } = useTranslation();
  const usb = activeSection === "usb";

  return (
    <header className="flex flex-shrink-0 flex-col gap-3 border-b border-border px-2 py-3 sm:px-4 xl:flex-row xl:items-center xl:justify-between">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
        <BookOpen size={20} className="text-foreground-muted" aria-hidden />
        <h1 className="text-base font-semibold tracking-tight">{t("library:page.title")}</h1>
        <span className="hidden text-foreground sm:inline" aria-hidden>|</span>
        <span className="text-xs text-foreground-subtle sm:whitespace-nowrap">
          {t("library:page.volumes", { count: counts.synced + counts.unsynced + counts.usb })}
        </span>
        <SectionTabs
          activeSection={activeSection}
          onSectionChange={onSectionChange}
          syncedCount={counts.synced}
          unsyncedCount={counts.unsynced}
          usbCount={counts.usb}
        />
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2 xl:justify-end">
        <ToolbarIconButton
          label={showSidebar ? t("library:page.hideFoldersPanel") : t("library:page.showFoldersPanel")}
          onClick={onToggleSidebar}
          pressed={showSidebar}
        >
          {showSidebar ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
        </ToolbarIconButton>

        <ToolbarIconButton
          label={usb ? t("library:page.scanUsb") : t("library:page.openLibraryFolder")}
          onClick={onOpenFolder}
        >
          {usb ? <Usb size={16} /> : <FolderOpen size={16} />}
        </ToolbarIconButton>

        <div className="flex items-center rounded-sm border border-border bg-surface p-0.5" role="group">
          <SegmentButton label={t("library:page.viewGrid")} active={viewMode === "grid"} onClick={() => onViewModeChange("grid")}>
            <LayoutGrid size={14} />
          </SegmentButton>
          <SegmentButton label={t("library:page.viewList")} active={viewMode === "list"} onClick={() => onViewModeChange("list")}>
            <List size={14} />
          </SegmentButton>
        </div>

        {!compact && (
          <div className="flex items-center rounded-sm border border-border bg-surface p-0.5" role="group">
            {DENSITIES.map(([density, label]) => (
              <SegmentButton
                key={density}
                label={t("library:page.densitySize", { label })}
                active={gridDensity === density}
                onClick={() => onGridDensityChange(density)}
                className="h-7 w-7 text-xs"
              >
                {label}
              </SegmentButton>
            ))}
          </div>
        )}

        {!usb && (
          <ToolbarIconButton label={t("library:duplicates.open")} onClick={onFindDuplicates}>
            <CopyCheck size={14} />
          </ToolbarIconButton>
        )}

        <ToolbarIconButton
          label={t("library:page.regenerateAllThumbnails")}
          onClick={onRegenerateThumbnails}
          disabled={regeneratingThumbnails}
        >
          <RefreshCw size={14} className={regeneratingThumbnails ? "animate-spin" : ""} />
        </ToolbarIconButton>
      </div>
    </header>
  );
}
