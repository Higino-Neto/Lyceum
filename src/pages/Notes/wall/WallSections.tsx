import { Fragment, useMemo, type ReactNode } from "react";
import { ChevronDown, PencilLine } from "lucide-react";
import { isWideNote, wallSections, wallSpot, type Note, type WallBook } from "../../../core/notes";
import { useTranslation } from "../../../i18n";
import { StickyNote } from "./StickyNote";
import { ABOUT } from "./wallFilter";
import type { WallSize } from "./useColumns";

/** The note open on the wall, drawn in the place it has among the others. */
export interface OpenOnWall {
  id: string;
  /** How many notes wide it wants to be, and how many it was when closed. */
  width: number;
  closed: number;
  draw: (place: { spot: { row: number; column: number }; span: number; size: WallSize }) => ReactNode;
}

interface WallProps {
  query: string;
  links: Map<string, number>;
  size: WallSize;
  open: OpenOnWall | null;
}

interface GridProps extends WallProps {
  notes: Note[];
  sourceKey: string | null;
  /** The place to start a new note, before or after the others. */
  blank?: { label: string; first: boolean; onPress: () => void };
}

const widthOf = (note: Note) => (isWideNote(note) ? 2 : 1);

function Grid({ notes, sourceKey, query, links, size, open, blank }: GridProps) {
  const { columns, note: side, gap } = size;
  // Notes far from the screen are not drawn; this is the room to keep for them.
  const cells = notes.reduce((sum, note) => sum + widthOf(note), blank ? 1 : 0);
  const height = Math.ceil(cells / columns) * (side + gap) - gap + 12;
  const openAt = open ? notes.findIndex(({ id }) => id === open.id) : -1;
  const blankTile = blank && (
    <button key="blank" type="button" data-blank="" onClick={blank.onPress} className="blank-note">
      {blank.label}
      <PencilLine size={20} aria-hidden />
    </button>
  );

  return (
    <div className="notes-grid" style={{ containIntrinsicHeight: `auto ${height}px` }}>
      {blank?.first && blankTile}
      {notes.map((note, index) => {
        if (!open || index !== openAt) {
          return <StickyNote key={note.id} note={note} sourceKey={sourceKey} query={query} links={links.get(note.id) ?? 0} />;
        }
        const span = Math.min(columns, open.width);
        const widths = [...(blank?.first ? [1] : []), ...notes.map((one, at) => (at === openAt ? open.closed : widthOf(one)))];
        const { row, column } = wallSpot(widths, index + (blank?.first ? 1 : 0), columns);
        return <Fragment key={note.id}>{open.draw({ spot: { row, column: Math.min(column, columns - span) }, span, size })}</Fragment>;
      })}
      {blank && !blank.first && blankTile}
    </div>
  );
}

const HEADING = "sticky top-[60px] z-[2] -mx-1.5 mb-3 bg-background px-1.5 py-2";

function Heading({ children }: { children: ReactNode }) {
  return <h2 className={HEADING}>{children}</h2>;
}

/** One book: what is about it and then its chapters, each of which folds. */
export function BookWall({ notes, sourceKey, aboutLabel, blank, folded, onFold, searching, ...grid }: Omit<GridProps, "sourceKey"> & {
  sourceKey: string;
  aboutLabel: string;
  /** Chapters folded away. A search looks inside them all the same. */
  folded: string[];
  onFold: (chapters: string[], fold: boolean) => void;
  searching: boolean;
}) {
  const { t } = useTranslation();
  const sections = useMemo(() => {
    const found = wallSections(notes, sourceKey);
    // There is always a place to write about the book.
    return blank && !found[0]?.about ? [{ key: "about", chapters: [], about: true, notes: [] }, ...found] : found;
  }, [blank, notes, sourceKey]);
  return (
    <>
      {sections.map((section) => {
        const name = section.about ? aboutLabel : section.chapters.join(" · ");
        const folds = section.about ? [ABOUT] : section.chapters;
        const closed = !searching && folds.length > 0 && folds.every((name) => folded.includes(name));
        // Alone, passages of no known chapter need no title.
        const label = name || (sections.length > 1 ? t("notes:wall.otherPassages") : "");
        return (
          <section key={section.key} data-chapters={section.chapters.length > 0 ? JSON.stringify(section.chapters) : undefined} className={`scroll-mt-[60px] ${closed ? "mb-2" : "mb-12"}`}>
            {label && (
              <Heading>
                {folds.length > 0 && !searching ? (
                  <button
                    type="button"
                    aria-expanded={!closed}
                    onClick={() => onFold(folds, !closed)}
                    className="group flex min-h-8 max-w-full items-center gap-2 text-left text-base font-semibold text-foreground-muted hover:text-foreground"
                  >
                    <span className="truncate">{label}</span>
                    <span className="text-sm font-normal tabular-nums text-foreground-subtle">{section.notes.length || ""}</span>
                    <ChevronDown size={16} aria-hidden className={`shrink-0 text-foreground-subtle transition ${closed ? "-rotate-90" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`} />
                  </button>
                ) : <span className="flex min-h-8 items-center truncate text-base font-semibold text-foreground-muted">{label}</span>}
              </Heading>
            )}
            {!closed && <Grid notes={section.notes} sourceKey={sourceKey} blank={section.about ? blank : undefined} {...grid} />}
          </section>
        );
      })}
    </>
  );
}

/** Every book with its first row of notes, or with all that a search found. */
export function AllBooksWall({ books, titleOf, onOpen, searching, size, ...grid }: WallProps & {
  books: WallBook[];
  titleOf: (key: string) => string;
  onOpen: (key: string) => void;
  searching: boolean;
}) {
  return (
    <>
      {books.map(({ key, notes }) => (
        <section key={key} className="mb-12">
          <Heading>
            <button type="button" onClick={() => onOpen(key)} className="flex min-h-8 max-w-full items-center gap-2.5 text-left text-base font-semibold text-foreground underline-offset-4 hover:underline">
              <span className="truncate">{titleOf(key)}</span>
              <span className="text-sm font-normal tabular-nums text-foreground-subtle">{notes.length}</span>
            </button>
          </Heading>
          <Grid notes={searching ? notes : firstRow(notes, size.columns, grid.open?.id)} sourceKey={key} size={size} {...grid} />
        </section>
      ))}
    </>
  );
}

function firstRow(notes: Note[], columns: number, openId?: string): Note[] {
  let room = Math.max(2, columns);
  return notes.filter((note) => {
    const width = widthOf(note);
    if (width > room) return note.id === openId;
    room -= width;
    return true;
  });
}

/** Loose notes and those of a page, with nothing to group them by. */
export function PlainWall(props: GridProps) {
  return <Grid {...props} />;
}
