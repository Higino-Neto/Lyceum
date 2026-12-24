import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BookOpen, Check, Download, Highlighter, Info, List, Minus, MoveHorizontal,
  NotebookPen, PanelTopClose, PanelTopOpen, PencilLine, Plus, RectangleVertical, RotateCw, Search,
} from "lucide-react";
import { Riffle } from "../../../../../components/icons/appIcons";
import type { NoteColor } from "../../../../../core/notes";
import { NOTE_COLORS } from "../../../../../core/notes";
import { NOTE_SWATCHES } from "../../../../../features/notes/noteColors";
import { useTranslation } from "../../../../../i18n";
import { ToolbarButton } from "../../browser/ToolbarButton";
import { ToolbarOverflow } from "../../browser/ToolbarOverflow";
import { isPinned, loadToolbarPins, saveToolbarPins, type ToolbarAction } from "../../browser/toolbarActions";
import type { FindRequest, FindState, PagePreview, ViewerAction, ViewerBarState } from "../pdfBridgeProtocol";
import { FindBar } from "./FindBar";
import { PageField } from "./PageField";

const PINS_KEY = "lyceum:reader-bar-pins";
/** Below these widths (one pane of a split screen) the bar gives up words, then zoom. */
const COMPACT_WIDTH = 760;
const TINY_WIDTH = 470;

/** The text of the pages can be set again (books that are not PDFs). */
export interface AppearanceControl {
  open: boolean;
  onToggle: (button: DOMRect) => void;
}

export interface HighlighterControl {
  active: boolean;
  color: NoteColor;
  onToggle: () => void;
  onColor: (color: NoteColor) => void;
}

export interface FindControl {
  open: boolean;
  state: FindState | null;
  focusRequest: number;
  onOpen: () => void;
  onFind: (request: FindRequest) => void;
  onClose: () => void;
}

interface ReaderBarProps {
  bar: ViewerBarState | null;
  chapter: string | null;
  chaptersOpen: boolean;
  onToggleChapters: () => void;
  chapterForPage: (page: number) => string | null;
  preview: PagePreview | null;
  pageFocusRequest: number;
  requestPreview: (text: string) => number;
  onGo: (text: string) => void;
  onAction: (action: ViewerAction) => void;
  find: FindControl;
  highlighter: HighlighterControl;
  notes: { open: boolean; onToggle: () => void };
  appearance?: AppearanceControl;
  /** The bar leaves the page alone until the pointer reaches the top. */
  autoHide: { active: boolean; onToggle: () => void };
  /** Absent when the pages do not come from a PDF of the reader's. */
  editing?: { active: boolean; onChange: (active: boolean) => void };
}

function useWidth() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(COMPACT_WIDTH);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * The bar over a book: where you are on the left, what you can do on the right.
 * A new tool is one more entry in `actions`; it gets its place in the bar and
 * in the "⋯" menu, where the reader pins what they use.
 */
export function ReaderBar({
  bar, chapter, chaptersOpen, onToggleChapters, chapterForPage, preview, pageFocusRequest, requestPreview,
  onGo, onAction, find, highlighter, notes, appearance, editing, autoHide,
}: ReaderBarProps) {
  const { t } = useTranslation();
  const [root, width] = useWidth();
  const [pins, setPins] = useState(() => loadToolbarPins(PINS_KEY));
  const pin = useCallback((id: string, pinned: boolean) => {
    setPins((current) => ({ ...current, [id]: pinned }));
  }, []);
  useEffect(() => {
    if (Object.keys(pins).length > 0) saveToolbarPins(pins, PINS_KEY);
  }, [pins]);
  const compact = width < COMPACT_WIDTH;
  const tiny = width < TINY_WIDTH;

  const actions: ToolbarAction[] = [
    {
      id: "find",
      label: `${t("pdf:bar.find")} (Ctrl+F)`,
      icon: <Search size={16} />,
      active: find.open,
      onClick: () => (find.open ? find.onClose() : find.onOpen()),
      pinnedByDefault: true,
    },
    {
      id: "highlighter",
      label: t("pdf:bar.highlighter"),
      icon: <Highlighter size={16} />,
      active: highlighter.active,
      onClick: highlighter.onToggle,
      pinnedByDefault: true,
      inline: (
        <span className="flex items-center">
          {/* Before the button, which stays under the pointer to be turned off. */}
          {highlighter.active && (
            <span role="radiogroup" aria-label={t("pdf:bar.highlighterColor")} className="flex items-center px-0.5">
              {NOTE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={highlighter.color === color}
                  aria-label={t(`notes:color.${color}`)}
                  title={t(`notes:color.${color}`)}
                  onClick={() => highlighter.onColor(color)}
                  className="grid h-7 w-5 place-items-center"
                >
                  <span
                    className={`h-3 w-3 rounded-full ${highlighter.color === color ? "ring-2 ring-foreground ring-offset-1 ring-offset-surface" : ""}`}
                    style={{ background: NOTE_SWATCHES[color] }}
                  />
                </button>
              ))}
            </span>
          )}
          <button
            type="button"
            onClick={highlighter.onToggle}
            title={t("pdf:bar.highlighter")}
            aria-label={t("pdf:bar.highlighter")}
            aria-pressed={highlighter.active}
            className={`flex h-8 w-8 flex-shrink-0 flex-col items-center justify-center gap-[3px] rounded-md transition-colors ${highlighter.active ? "bg-primary-muted text-primary" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
          >
            <Highlighter size={15} />
            <span className="h-[3px] w-4 rounded-full" style={{ background: NOTE_SWATCHES[highlighter.color] }} />
          </button>
        </span>
      ),
    },
    {
      id: "notes",
      label: t("notes:notebook.title"),
      icon: <NotebookPen size={16} />,
      active: notes.open,
      onClick: notes.onToggle,
      pinnedByDefault: true,
    },
    { id: "riffle", label: t("pdf:bookEdge.dialogTitle"), icon: <Riffle size={16} />, onClick: () => onAction("riffle"), pinnedByDefault: false },
    // Too narrow for the zoom of the bar.
    ...(tiny ? [
      { id: "zoom-in", label: t("pdf:bar.zoomIn"), icon: <Plus size={16} />, onClick: () => onAction("zoom-in"), pinnedByDefault: false },
      { id: "zoom-out", label: t("pdf:bar.zoomOut"), icon: <Minus size={16} />, onClick: () => onAction("zoom-out"), pinnedByDefault: false },
    ] : []),
    { id: "fit-width", label: t("pdf:bar.fitWidth"), icon: <MoveHorizontal size={16} />, active: bar?.fit === "width", onClick: () => onAction("fit-width"), pinnedByDefault: false },
    { id: "fit-page", label: t("pdf:bar.fitPage"), icon: <RectangleVertical size={16} />, active: bar?.fit === "page", onClick: () => onAction("fit-page"), pinnedByDefault: false },
    { id: "spread", label: t("pdf:bar.spread"), icon: <BookOpen size={16} />, active: bar?.spread, onClick: () => onAction("spread"), pinnedByDefault: false },
    { id: "rotate", label: t("pdf:bar.rotate"), icon: <RotateCw size={16} />, onClick: () => onAction("rotate"), pinnedByDefault: false },
    ...(editing ? [{ id: "edit", label: t("pdf:bar.edit"), icon: <PencilLine size={16} />, active: editing.active, onClick: () => editing.onChange(!editing.active), pinnedByDefault: false }] : []),
    { id: "save", label: editing ? t("pdf:bar.saveCopy") : t("pdf:bar.saveAsPdf"), icon: <Download size={16} />, onClick: () => onAction("save"), pinnedByDefault: false },
    { id: "auto-hide", label: autoHide.active ? t("pdf:bar.keepBar") : t("pdf:bar.hideBar"), icon: autoHide.active ? <PanelTopOpen size={16} /> : <PanelTopClose size={16} />, active: autoHide.active, onClick: autoHide.onToggle, pinnedByDefault: false },
    { id: "info", label: t("pdf:bar.info"), icon: <Info size={16} />, onClick: () => onAction("info"), pinnedByDefault: false },
  ];

  return (
    <div ref={root} role="toolbar" aria-label={t("pdf:bar.label")} className="relative z-30 flex h-11 flex-shrink-0 items-center gap-0.5 border-b border-border bg-surface px-2">
      <button
        type="button"
        onClick={onToggleChapters}
        title={t("pdf:chapters.toggleTitle")}
        aria-label={t("pdf:chapters.toggle")}
        aria-pressed={chaptersOpen}
        className={`flex h-8 min-w-8 items-center justify-center gap-2 rounded-md px-2 text-[13px] transition-colors ${chaptersOpen ? "bg-surface-muted text-primary" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
      >
        <List size={16} className="flex-shrink-0" />
        {!compact && <span className="max-w-64 truncate">{chapter ?? t("pdf:chapters.toggle")}</span>}
      </button>
      {bar && (
        <PageField
          bar={bar}
          preview={preview}
          focusRequest={pageFocusRequest}
          chapterForPage={chapterForPage}
          requestPreview={requestPreview}
          onGo={onGo}
        />
      )}

      <span className="min-w-2 flex-1" />

      {editing?.active ? (
        <>
          <button
            type="button"
            onClick={() => onAction("save")}
            className={`flex h-8 items-center gap-2 rounded-md px-3 text-[13px] transition-colors ${bar?.modified ? "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
          >
            <Download size={15} />
            {t("pdf:bar.saveCopy")}
          </button>
          <button type="button" onClick={() => editing.onChange(false)} className="flex h-8 items-center gap-2 rounded-md px-3 text-[13px] text-foreground transition-colors hover:bg-surface-muted">
            <Check size={15} />
            {t("pdf:bar.editDone")}
          </button>
        </>
      ) : (
        <>
          {bar && !tiny && (
            <>
              <ToolbarButton label={`${t("pdf:bar.zoomOut")} (Ctrl+−)`} onClick={() => onAction("zoom-out")}><Minus size={15} /></ToolbarButton>
              <button
                type="button"
                onClick={() => onAction("fit-width")}
                title={t("pdf:bar.fitWidth")}
                aria-label={t("pdf:bar.fitWidth")}
                className="h-8 min-w-11 rounded-md px-1 text-center text-[13px] tabular-nums text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
              >
                {Math.round(bar.scale * 100)}%
              </button>
              <ToolbarButton label={`${t("pdf:bar.zoomIn")} (Ctrl++)`} onClick={() => onAction("zoom-in")}><Plus size={15} /></ToolbarButton>
              <span className="mx-1.5 h-4 w-px flex-shrink-0 bg-border-strong" />
            </>
          )}
          {actions.filter((action) => isPinned(action, pins)).map((action) => (
            <span key={action.id} className="contents">
              {action.inline ?? <ToolbarButton label={action.label} active={action.active} onClick={() => action.onClick?.()}>{action.icon}</ToolbarButton>}
            </span>
          ))}
          {appearance && (
            <button
              type="button"
              onClick={(event) => appearance.onToggle(event.currentTarget.getBoundingClientRect())}
              title={t("pdf:look.title")}
              aria-label={t("pdf:look.title")}
              aria-haspopup="dialog"
              aria-expanded={appearance.open}
              className={`mx-1 flex h-8 flex-shrink-0 items-center gap-2 rounded-md px-2.5 text-[13px] font-semibold transition-colors ${appearance.open ? "bg-primary text-primary-foreground" : "bg-surface-muted text-foreground hover:bg-border-strong"}`}
            >
              <span aria-hidden="true" className="font-serif text-[18px] leading-none">Aa</span>
              {!compact && t("pdf:look.title")}
            </button>
          )}
          <ToolbarOverflow actions={actions} pins={pins} onPin={pin} />
        </>
      )}

      {find.open && <FindBar state={find.state} focusRequest={find.focusRequest} onFind={find.onFind} onClose={find.onClose} />}
    </div>
  );
}
