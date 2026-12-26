import { lazy, Suspense, type PointerEvent as ReactPointerEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { TabProvider } from "../../../contexts/TabContext";
import { useTranslation } from "../../../i18n";
import type { ReadingLaunchState } from "../../ReadingPage/ReadingPage";

// The whole reader: only loaded once a book opens beside the library.
const ReadingWorkspace = lazy(() =>
  import("../../ReadingPage/ReadingPage").then((module) => ({ default: module.ReadingWorkspace })),
);

interface LibraryReadingPreviewPaneProps {
  width: number;
  incomingTab: ReadingLaunchState | null;
  onIncomingTabConsumed: () => void;
  onClose: () => void;
  onResizeStart: (event: ReactPointerEvent) => void;
  drawer?: boolean;
}

export default function LibraryReadingPreviewPane({
  width,
  incomingTab,
  onIncomingTabConsumed,
  onClose,
  onResizeStart,
  drawer = false,
}: LibraryReadingPreviewPaneProps) {
  const { t } = useTranslation();
  const osReducedMotion = useReducedMotion();
  const reduceMotion = osReducedMotion ||
    (typeof document !== "undefined" && document.documentElement.dataset.reducedEffects === "true");
  return (
    <motion.aside
      data-library-preview
      className={`lyceum-library-reading-preview h-full overflow-hidden rounded-sm border border-border bg-background ${
        drawer ? "fixed bottom-2 right-2 top-2 z-50 h-auto shadow-2xl" : "relative flex-shrink-0"
      }`}
      style={{
        flexBasis: drawer ? undefined : width,
        width: drawer ? "min(94vw, 640px)" : width,
        minWidth: drawer ? 0 : 380,
        maxWidth: drawer ? undefined : 900,
      }}
      initial={reduceMotion ? false : { opacity: 0, x: 28 }}
      animate={{ opacity: 1, x: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 24 }}
      transition={reduceMotion
        ? { duration: 0 }
        : { type: "spring", stiffness: 410, damping: 36, mass: 0.82 }}
    >
      <button
        type="button"
        onPointerDown={onResizeStart}
        className={`absolute left-0 top-0 z-20 h-full w-1 cursor-col-resize bg-transparent hover:bg-primary-hover ${
          drawer ? "hidden" : ""
        }`}
        title={t("library:preview.resize")}
      />

      <div className="flex h-full min-w-0 flex-col">
        <div className="min-h-0 flex-1">
          <TabProvider scope="preview">
            <Suspense fallback={null}>
              <ReadingWorkspace
                incomingTab={incomingTab}
                onIncomingTabConsumed={onIncomingTabConsumed}
                onEmptyTabs={onClose}
                onClosePanel={onClose}
                enableShortcuts={false}
              />
            </Suspense>
          </TabProvider>
        </div>
      </div>
    </motion.aside>
  );
}
