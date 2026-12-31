import { useEffect, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { motion } from "motion/react";
import { useTranslation } from "../../../i18n";

interface LibrarySidebarProps {
  open: boolean;
  /** Overlay drawer instead of a resizable column. */
  drawer: boolean;
  width: number;
  reduceMotion: boolean;
  onClose: () => void;
  onResizeStart: (event: ReactPointerEvent) => void;
  children: ReactNode;
}

/**
 * Left-hand column that holds the folder tree. On small windows it is a drawer
 * inside the page: solid, and clear of the title bar and the app menu.
 */
export default function LibrarySidebar({ open, drawer, width, reduceMotion, onClose, onResizeStart, children }: LibrarySidebarProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open || !drawer) return;
    // Bubbling and not prevented: a menu, a dialog or a field takes Escape first.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if ((event.target as HTMLElement | null)?.closest?.("input, textarea, [role=dialog], [role=menu]")) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawer, onClose, open]);

  if (!open) return null;
  return (
    <>
      <motion.aside
        data-library-sidebar
        className={`overflow-hidden rounded-sm border border-border ${
          drawer
            ? "absolute inset-y-1 left-1 z-50 bg-surface shadow-2xl xs:inset-y-2 xs:left-2"
            : "lyceum-library-sidebar relative h-full flex-shrink-0 bg-surface/50"
        }`}
        style={{ width: drawer ? "min(88%, 320px)" : width }}
        initial={drawer && !reduceMotion ? { x: -24, opacity: 0 } : false}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.16, ease: "easeOut" }}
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
      </motion.aside>
      {drawer && (
        <button
          type="button"
          className="absolute inset-0 z-40 bg-backdrop"
          onClick={onClose}
          aria-label={t("library:page.closeFoldersPanel")}
        />
      )}
    </>
  );
}
