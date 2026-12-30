import { memo } from "react";
import { BookOpen } from "lucide-react";
import { anchorsForSource, isHighlightOnly, writtenText, type Note, type NoteAnchor } from "../../../../core/notes";
import { useTranslation } from "../../../../i18n";
import { NOTE_SWATCHES } from "../../noteColors";
import { anchorShortLabel, relativeTime } from "./format";

interface NoteCardProps {
  note: Note;
  /** Source being browsed: its passages come first. */
  sourceKey: string | null;
  selected: boolean;
  /** Shown when browsing every source. */
  sourceTitle?: string | null;
  linkCount: number;
  /** `reveal`: Ctrl/Cmd+click also brings the passage into view in the reader. */
  onSelect: (note: Note, reveal: boolean) => void;
  onReveal: (note: Note, anchor: NoteAnchor) => void;
}

/** Plain text of the body without `[[link]]` brackets, for previews. */
function previewText(text: string): string {
  return text.replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\s+/g, " ").trim();
}

function NoteCardImpl({ note, sourceKey, selected, sourceTitle, linkCount, onSelect, onReveal }: NoteCardProps) {
  const { t, i18n } = useTranslation();
  const highlightOnly = isHighlightOnly(note);
  const local = sourceKey ? anchorsForSource(note, sourceKey).sort((a, b) => a.position - b.position) : [];
  const anchors = local.length > 0 ? local : note.anchors;
  const first = anchors[0];
  const excerpt = note.anchors.find((anchor) => anchor.excerpt)?.excerpt ?? null;
  const title = note.title?.trim() || null;
  const body = previewText(writtenText(note.body));
  // Title, then at most two lines of what was written (or of the passage,
  // for a bare highlight). Without a title the text itself leads.
  const snippet = body || (excerpt ? previewText(excerpt) : "");
  const quiet = !body && highlightOnly;

  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      data-note-card={note.id}
      onClick={(event) => onSelect(note, event.ctrlKey || event.metaKey)}
      title={t("notes:card.ctrlClick")}
      className={[
        "group relative cursor-pointer rounded-md px-3 py-2 transition-colors",
        selected ? "bg-surface-muted" : "hover:bg-surface-muted/50",
      ].join(" ")}
    >
      <div className="flex items-baseline gap-2">
        <span className="h-1.5 w-1.5 flex-shrink-0 -translate-y-0.5 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[note.color] }} />
        {title ? (
          <p className="min-w-0 flex-1 truncate text-[13px] font-medium leading-snug text-foreground">{title}</p>
        ) : (
          <p className={`line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug ${quiet ? "italic text-foreground-muted" : "text-foreground"}`}>
            {snippet || t("notes:untitled")}
          </p>
        )}
      </div>
      {title && snippet && snippet !== title && (
        <p className={`mt-0.5 line-clamp-2 pl-3.5 text-xs leading-relaxed text-foreground-subtle ${quiet ? "italic" : ""}`}>{snippet}</p>
      )}
      <div className="mt-1 flex items-center gap-2 pl-3.5 text-[11px] text-foreground-subtle/80">
        {first && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onReveal(note, first);
            }}
            title={t("notes:card.reveal")}
            aria-label={t("notes:card.reveal")}
            className="flex-shrink-0 rounded-sm hover:text-primary"
          >
            {anchorShortLabel(first) || <BookOpen size={12} aria-hidden />}
          </button>
        )}
        {sourceTitle && <span className="min-w-0 truncate">{sourceTitle}</span>}
        {linkCount > 0 && <span className="flex-shrink-0">{t("notes:card.links", { count: linkCount })}</span>}
        <span className="ml-auto flex-shrink-0">{relativeTime(note.updatedAt, i18n.language)}</span>
      </div>
    </div>
  );
}

export const NoteCard = memo(NoteCardImpl);
