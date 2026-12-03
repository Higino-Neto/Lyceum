import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useTranslation } from "../../../i18n";

interface LibrarySidebarProps {
  open: boolean;
  /** Overlay drawer instead of a resizable column. */
  drawer: boolean;
  width: number;
  onClose: () => void;
  onResizeStart: (event: ReactPointerEvent) => void;
  children: ReactNode;
}

/** Left-hand column (or drawer) that holds the folder tree. */
export default function LibrarySidebar({ open, drawer, width, onClose, onResizeStart, children }: LibrarySidebarProps) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <>
      <aside
        className={`lyceum-library-sidebar h-full overflow-hidden rounded-sm border border-border bg-overlay ${
          drawer ? "fixed bottom-2 left-2 top-2 z-50 shadow-2xl" : "relative flex-shrink-0 bg-surface/50"
        }`}
        style={{ width: drawer ? "min(88vw, 320px)" : width }}
      >
        <div className="h-full overflow-y-auto">{children}</div>
        {!drawer && (
          <button
            type="button"
            tabIndex={-1}
            onPointerDown={onResizeStart}
            className="absolute right-0 top-0 h-full w-1 cursor-col-resize bg-transparent hover:bg-primary-hover"
            title={t("library:page.resizeFoldersPanel")}
            aria-hidden
          />
        )}
      </aside>
      {drawer && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-backdrop"
          onClick={onClose}
          aria-label={t("library:page.closeFoldersPanel")}
        />
      )}
    </>
  );
}
