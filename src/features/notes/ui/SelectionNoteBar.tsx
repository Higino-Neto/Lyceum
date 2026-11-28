import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link2, NotebookPen } from "lucide-react";
import type { NoteColor } from "../../../core/notes";
import { useTranslation } from "../../../i18n";
import { NoteColorDots } from "./NoteColorDots";
import { placeNear, type ViewportRect } from "./floatingPosition";

interface SelectionNoteBarProps {
  rect: ViewportRect;
  onHighlight: (color: NoteColor) => void;
  onNote: () => void;
  /** Title of the note open in the Caderno, offered as an attach target. */
  attachTitle?: string | null;
  onAttach?: () => void;
  /** Extra actions of the reader (e.g. translate). */
  children?: React.ReactNode;
}

/**
 * Floating actions over a text selection: one click highlights in a colour,
 * "Note" writes about it, "Attach" adds it to the note open in the Caderno.
 */
export function SelectionNoteBar({ rect, onHighlight, onNote, attachTitle, onAttach, children }: SelectionNoteBarProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setPosition(placeNear(rect, { width: element.offsetWidth, height: element.offsetHeight }));
  }, [rect, attachTitle]);

  return createPortal(
    <div
      ref={ref}
      role="toolbar"
      aria-label={t("notes:selection.toolbar")}
      data-note-floating
      onMouseDown={(event) => event.preventDefault()}
      className="fixed z-[60] flex items-center gap-0.5 rounded-lg border border-border-strong bg-overlay p-1 text-xs text-foreground shadow-xl backdrop-blur"
      style={position ? { left: position.left, top: position.top } : { left: -9999, top: -9999 }}
    >
      <NoteColorDots size="sm" onChange={onHighlight} actionLabel={t("notes:selection.highlight")} />
      <span className="mx-1 h-5 w-px bg-border" />
      <button
        type="button"
        onClick={onNote}
        title={`${t("notes:selection.note")} (N)`}
        className="flex h-7 items-center gap-1.5 rounded-md px-2 font-medium text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
      >
        <NotebookPen size={14} />
        {t("notes:selection.note")}
      </button>
      {attachTitle && onAttach && (
        <button
          type="button"
          onClick={onAttach}
          title={t("notes:selection.attachTo", { title: attachTitle })}
          className="flex h-7 max-w-[200px] items-center gap-1.5 rounded-md px-2 text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
        >
          <Link2 size={14} className="flex-shrink-0" />
          <span className="truncate">{attachTitle}</span>
        </button>
      )}
      {children}
    </div>,
    document.body,
  );
}
