import { memo } from "react";
import { MapPin, Quote } from "lucide-react";
import { anchorsForSource, isHighlightOnly, noteDisplayTitle, type Note, type NoteAnchor } from "../../../../core/notes";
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
  onSelect: (note: Note) => void;
  onReveal: (note: Note, anchor: NoteAnchor) => void;
}

function NoteCardImpl({ note, sourceKey, selected, sourceTitle, linkCount, onSelect, onReveal }: NoteCardProps) {
  const { t, i18n } = useTranslation();
  const highlightOnly = isHighlightOnly(note);
  const local = sourceKey ? anchorsForSource(note, sourceKey).sort((a, b) => a.position - b.position) : [];
  const anchors = local.length > 0 ? local : note.anchors;
  const first = anchors[0];
  const excerpt = note.anchors.find((anchor) => anchor.excerpt)?.excerpt ?? null;
  const title = noteDisplayTitle(note, 160) || t("notes:untitled");
  const bodyPreview = note.title && note.body.trim() ? note.body.trim().replace(/\s+/g, " ").slice(0, 220) : null;

  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      data-note-card={note.id}
      onClick={() => onSelect(note)}
      className={[
        "group relative flex cursor-pointer gap-3 rounded-md border px-3 py-2.5 transition-colors",
        selected ? "border-primary-border bg-primary-muted/60" : "border-transparent hover:border-border hover:bg-surface-muted/70",
      ].join(" ")}
    >
      <span className="mt-0.5 w-1 flex-shrink-0 self-stretch rounded-full" style={{ backgroundColor: NOTE_SWATCHES[note.color] }} />
      <div className="min-w-0 flex-1">
        {highlightOnly ? (
          <p className="line-clamp-3 text-sm italic leading-snug text-foreground">
            <Quote size={11} className="mr-1 inline -translate-y-0.5 text-foreground-subtle" />
            {title}
          </p>
        ) : (
          <>
            <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{title}</p>
            {bodyPreview && <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-foreground-muted">{bodyPreview}</p>}
            {excerpt && excerpt !== title && (
              <p className="mt-1 line-clamp-2 border-l-2 border-border-strong pl-2 text-xs italic leading-relaxed text-foreground-muted">{excerpt}</p>
            )}
          </>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-foreground-subtle">
          {first && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onReveal(note, first);
              }}
              title={t("notes:card.reveal")}
              className="flex items-center gap-1 rounded-sm px-1 py-0.5 font-medium text-foreground-muted transition-colors hover:bg-surface hover:text-primary"
            >
              <MapPin size={11} />
              {anchorShortLabel(first)}
            </button>
          )}
          {anchors.length > 1 && <span>{t("notes:card.morePassages", { count: anchors.length - 1 })}</span>}
          {linkCount > 0 && <span>{t("notes:card.links", { count: linkCount })}</span>}
          {sourceTitle && <span className="max-w-[180px] truncate">{sourceTitle}</span>}
          {note.tags.slice(0, 3).map((tag) => <span key={tag} className="text-primary">#{tag}</span>)}
          <span className="ml-auto">{relativeTime(note.updatedAt, i18n.language)}</span>
        </div>
      </div>
    </div>
  );
}

export const NoteCard = memo(NoteCardImpl);
