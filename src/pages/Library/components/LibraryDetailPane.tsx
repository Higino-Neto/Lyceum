import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "../../../i18n";

interface DrawerBackdropProps {
  open: boolean;
  label: string;
  reduceMotion: boolean;
  onClose: () => void;
}

/** Click-to-close backdrop behind a panel shown as a drawer on small windows. */
export function DrawerBackdrop({ open, label, reduceMotion, onClose }: DrawerBackdropProps) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.button
          type="button"
          className="fixed inset-0 z-40 bg-backdrop"
          onClick={onClose}
          aria-label={label}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.16 }}
        />
      )}
    </AnimatePresence>
  );
}

interface LibraryDetailPaneProps {
  open: boolean;
  /** Overlay drawer instead of a resizable column. */
  drawer: boolean;
  width: number;
  reduceMotion: boolean;
  onClose: () => void;
  onResizeStart: (event: ReactPointerEvent) => void;
  children: ReactNode;
}

/** Right-hand column (or drawer) that holds the book detail panel. */
export default function LibraryDetailPane({
  open,
  drawer,
  width,
  reduceMotion,
  onClose,
  onResizeStart,
  children,
}: LibraryDetailPaneProps) {
  const { t } = useTranslation();
  return (
    <>
      <DrawerBackdrop
        open={open && drawer}
        label={t("library:page.closeDetails")}
        reduceMotion={reduceMotion}
        onClose={onClose}
      />
      <AnimatePresence initial={false}>
        {open && (
          <motion.aside
            className={`lyceum-library-detail h-full overflow-hidden rounded-sm border border-border ${
              drawer ? "fixed bottom-2 right-2 top-2 z-50 h-auto bg-overlay shadow-2xl" : "relative flex-shrink-0 bg-surface/50"
            }`}
            style={{
              flexBasis: drawer ? undefined : width,
              width: drawer ? "min(92vw, 420px)" : width,
              minWidth: drawer ? 0 : 300,
              maxWidth: drawer ? undefined : 760,
            }}
            initial={reduceMotion ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 20 }}
            transition={reduceMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 420, damping: 36, mass: 0.8 }}
          >
            {!drawer && (
              <button
                type="button"
                tabIndex={-1}
                onPointerDown={onResizeStart}
                className="absolute left-0 top-0 z-20 h-full w-1 cursor-col-resize bg-transparent hover:bg-primary-hover"
                title={t("library:page.resizeDetails")}
                aria-hidden
              />
            )}
            <div className="h-full overflow-y-auto">{children}</div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
