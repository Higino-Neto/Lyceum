import { memo, type CSSProperties } from "react";
import { Link2, Quote } from "lucide-react";
import { fromMatch, isHighlightOnly, isWideNote, plainPreview, searchPieces, shownPassage, wallNoteKind, type Note } from "../../../core/notes";
import { NOTE_SWATCHES } from "../../../features/notes/noteColors";
import { useTranslation } from "../../../i18n";

/** A text with what the search found standing out. */
export function Found({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  return <>{searchPieces(text, query).map((piece, index) => (piece.found ? <mark key={index}>{piece.text}</mark> : piece.text))}</>;
}

interface StickyNoteProps {
  note: Note;
  /** The book of the wall, whose passage the note shows. */
  sourceKey: string | null;
  query: string;
  links: number;
}

/**
 * A closed note. Its paper is coloured only when there is something written in
 * it, so that what the reader thought stands out from what the book says; a
 * bare passage keeps its colour in the folded corner.
 */
export const StickyNote = memo(function StickyNote({ note, sourceKey, query, links }: StickyNoteProps) {
  const { t } = useTranslation();
  const kind = wallNoteKind(note);
  const passage = shownPassage(note, sourceKey)?.excerpt?.replace(/\s+/g, " ").trim() ?? "";
  const title = note.title?.trim() ?? "";
  const text = fromMatch(plainPreview(note.body), query, 70);
  const more = note.anchors.length - 1;
  const quoted = note.citations.length + Math.max(0, more);
  const tag = note.tags[0];
  const colour = `var(--paper-${note.color})`;
  const style: CSSProperties & Record<"--paper" | "--fold", string | undefined> = isHighlightOnly(note)
    ? { "--paper": "var(--paper-none)", "--fold": note.color === "none" ? undefined : `color-mix(in srgb, ${colour}, ${NOTE_SWATCHES[note.color]} 45%)` }
    : { "--paper": colour, "--fold": undefined };
  const counts = (
    <>
      {quoted > 0 && <span title={t("notes:wall.passages", { count: quoted })}><Quote size={14} aria-hidden />{quoted}</span>}
      {links > 0 && <span title={t("notes:card.links", { count: links })}><Link2 size={15} aria-hidden />{links}</span>}
    </>
  );

  return (
    <button type="button" data-note={note.id} data-kind={kind} draggable={Boolean(passage)} data-wide={isWideNote(note) || undefined} style={style} className="sticky-note">
      {kind === "passage" && <span data-lines className="sticky-passage"><Found text={fromMatch(passage, query, 120) || t("notes:untitled")} query={query} /></span>}
      {kind === "annotated" && (
        <>
          {title && <span data-lines data-over="" className="sticky-title"><Found text={title} query={query} /></span>}
          {text && (title
            ? <span data-lines className="sticky-text"><Found text={text} query={query} /></span>
            : <span data-lines data-short={text.length < 48 || undefined} className="sticky-thought"><Found text={text} query={query} /></span>)}
          {passage && <span data-lines className="sticky-source"><Found text={fromMatch(passage, query, 35)} query={query} /></span>}
        </>
      )}
      {kind === "written" && (
        <>
          {title
            ? <span data-lines className="sticky-title"><Found text={title} query={query} /></span>
            : <span data-lines className="sticky-thought"><Found text={text || t("notes:untitled")} query={query} /></span>}
          {title && text && <span data-lines className="sticky-text"><Found text={text} query={query} /></span>}
          {(tag || quoted > 0 || links > 0) && (
            <span className="sticky-foot">
              {tag && <span className="min-w-0 truncate">#<Found text={tag} query={query} /></span>}
              {counts}
            </span>
          )}
        </>
      )}
    </button>
  );
});
