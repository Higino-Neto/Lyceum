import { forwardRef, useCallback, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeftRight, ExternalLink } from "lucide-react";
import { useTabContext } from "../../../../contexts/TabContext";
import type { DropTarget } from "../../../../features/reader-tabs/model/dropZones";
import { NOTEBOOK_CLOSE_SHARE, saveNotebookShare } from "../../../../features/notes/notebookSize";
import { useTranslation } from "../../../../i18n";
import { springFast } from "../../../../utils/motionPresets";
import ReaderPane, { type PaneSession } from "./ReaderPane";

interface ReaderStageProps {
  chromeless: boolean;
  session: PaneSession;
  dropTarget: DropTarget | null;
  isDragging: boolean;
  onOpenFile: () => void;
}

const KEYBOARD_STEP = 0.05;
const noop = () => undefined;
/** Only the focused pane feeds the reading session. */
const IDLE_PANE_SESSION: PaneSession = {
  hasSessionStarted: false,
  hasSessionFinished: false,
  onReadingInfo: noop,
  onTotalBookPages: noop,
};

/**
 * The reading area: one pane, or two side by side with a resizable divider.
 * Panes are keyed by tab id in one flat list so entering or leaving a split
 * keeps the visible viewer mounted (no reload, no lost position).
 */
const ReaderStage = forwardRef<HTMLDivElement, ReaderStageProps>(function ReaderStage(
  { chromeless, session, dropTarget, isDragging, onOpenFile },
  ref,
) {
  const { t } = useTranslation();
  const { tabs, activeTabId, activeSplit, visibleTabIds, setActiveTab, setSplitRatio, swapSplit, removeTab } = useTabContext();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [resizing, setResizing] = useState(false);
  /** The Caderno is being dragged shut. */
  const [closing, setClosing] = useState<string | null>(null);
  const isSplit = visibleTabIds.length === 2 && activeSplit;
  const ratio = activeSplit?.ratio ?? 0.5;

  const setRefs = useCallback((node: HTMLDivElement | null) => {
    stageRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!activeSplit || event.button !== 0) return;
    event.preventDefault();
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    setResizing(true);
    const isNotes = (id: string) => tabs.find((tab) => tab.id === id)?.kind === "notes";
    const notesId = [activeSplit.leftId, activeSplit.rightId].find(isNotes) ?? null;
    let share: number | null = null;
    const move = (moveEvent: PointerEvent) => {
      const left = (moveEvent.clientX - stage.left) / stage.width;
      setSplitRatio(activeSplit.leftId, left);
      if (!notesId) return;
      share = notesId === activeSplit.leftId ? left : 1 - left;
      setClosing(share < NOTEBOOK_CLOSE_SHARE ? notesId : null);
    };
    const stop = (stopEvent: PointerEvent) => {
      setResizing(false);
      setClosing(null);
      if (notesId && share !== null && stopEvent.type === "pointerup") {
        if (share < NOTEBOOK_CLOSE_SHARE) removeTab(notesId);
        else saveNotebookShare(share);
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const onDividerKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!activeSplit) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setSplitRatio(activeSplit.leftId, ratio + (event.key === "ArrowLeft" ? -KEYBOARD_STEP : KEYBOARD_STEP));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setSplitRatio(activeSplit.leftId, event.key === "Home" ? 0 : 1);
    }
  };

  const panes = visibleTabIds
    .map((id) => tabs.find((tab) => tab.id === id))
    .filter((tab): tab is NonNullable<typeof tab> => Boolean(tab));
  // Writing in the Caderno keeps the reader beside it as the reading session.
  const focusedTab = panes.find((tab) => tab.id === activeTabId);
  const sessionTabId = focusedTab?.kind === "notes"
    ? panes.find((tab) => tab.id !== activeTabId)?.id ?? activeTabId
    : activeTabId;

  return (
    <div
      ref={setRefs}
      data-reader-stage
      data-resizing={resizing || undefined}
      className="relative flex min-h-0 flex-1 bg-surface"
    >
      {panes.flatMap((tab, index) => {
        const focused = tab.id === activeTabId;
        const pane = (
          <section
            key={tab.id}
            data-reader-pane={tab.id}
            aria-label={tab.fileName}
            onPointerDownCapture={() => {
              if (!focused) setActiveTab(tab.id);
            }}
            className={`relative min-h-0 min-w-0 overflow-hidden ${closing === tab.id ? "opacity-40" : ""}`}
            style={isSplit ? { flex: index === 0 ? `0 0 ${ratio * 100}%` : "1 1 0%" } : { flex: "1 1 0%" }}
          >
            {/* Focused pane marker in a split: a hairline in the accent, no shadow. */}
            {isSplit && (
              <span
                aria-hidden
                className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 transition-colors ${focused ? "bg-primary" : "bg-transparent"}`}
              />
            )}
            <ReaderPane
              tab={tab}
              chromeless={chromeless}
              session={tab.id === sessionTabId ? session : IDLE_PANE_SESSION}
              onOpenFile={onOpenFile}
            />
          </section>
        );
        if (index === 1 && isSplit) {
          return [
            <div
              key="split-divider"
              role="separator"
              aria-orientation="vertical"
              aria-label={t("tabs:split.divider")}
              aria-valuemin={20}
              aria-valuemax={80}
              aria-valuenow={Math.round(ratio * 100)}
              tabIndex={0}
              title={t("tabs:split.divider")}
              onPointerDown={startResize}
              onDoubleClick={() => activeSplit && setSplitRatio(activeSplit.leftId, 0.5)}
              onKeyDown={onDividerKey}
              className="group relative z-20 w-px flex-shrink-0 cursor-col-resize bg-border focus-visible:outline-none"
            >
              <span
                className={`absolute inset-y-0 -left-1 w-[9px] transition-colors group-hover:bg-primary-hover/30 group-focus-visible:bg-primary-hover/30 ${resizing ? "bg-primary-hover/30" : ""}`}
              />
              {!chromeless && !resizing && activeSplit && (
                <button
                  type="button"
                  title={t("tabs:split.swap")}
                  aria-label={t("tabs:split.swap")}
                  onPointerDown={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    swapSplit(activeSplit.leftId);
                  }}
                  className="absolute left-1/2 top-1/2 z-30 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-surface text-foreground-muted opacity-70 shadow-sm transition-all hover:scale-105 hover:border-primary-border hover:text-primary hover:opacity-100 focus-visible:opacity-100"
                >
                  <ArrowLeftRight size={13} />
                </button>
              )}
            </div>,
            pane,
          ];
        }
        return [pane];
      })}

      {resizing && <div className="fixed inset-0 z-50 cursor-col-resize" />}

      <DropOverlay target={isDragging ? dropTarget : null} visible={isDragging} />
    </div>
  );
});

export default ReaderStage;

function DropOverlay({ target, visible }: { target: DropTarget | null; visible: boolean }) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const zone = target === "left" || target === "right" || target === "center" ? target : null;
  const geometry = zone === "left"
    ? { left: "0%", width: "50%" }
    : zone === "right"
      ? { left: "50%", width: "50%" }
      : { left: "0%", width: "100%" };

  return (
    <AnimatePresence>
      {visible && (
        // Covers the readers while dragging so iframes never swallow the pointer.
        <motion.div
          key="drop-overlay"
          className="absolute inset-0 z-40"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.12 }}
        >
          {zone && (
            <motion.div
              className="absolute inset-y-0 p-2"
              initial={false}
              animate={geometry}
              transition={reduceMotion ? { duration: 0 } : springFast}
            >
              <div className="flex h-full w-full items-start justify-center rounded-md border border-primary-border bg-primary-muted/60 pt-6">
                <span className="rounded-sm bg-surface px-2.5 py-1 text-xs font-medium text-primary">
                  {t(`tabs:drop.${zone}`)}
                </span>
              </div>
            </motion.div>
          )}
          {target === "outside" && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="flex items-center gap-2 rounded-sm bg-surface px-3 py-1.5 text-xs font-medium text-foreground">
                <ExternalLink size={13} />
                {t("tabs:drop.outside")}
              </span>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
