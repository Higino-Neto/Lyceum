import { useMemo, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { isWideNote, wallSections, type Note, type WallBook } from "../../../core/notes";
import { useTranslation } from "../../../i18n";
import { StickyNote } from "./StickyNote";
import { GAP, NOTE } from "./useColumns";

interface GridProps {
  notes: Note[];
  sourceKey: string | null;
  query: string;
  links: Map<string, number>;
  columns: number;
}

function Grid({ notes, sourceKey, query, links, columns }: GridProps) {
  // Notes far from the screen are not drawn; this is the room to keep for them.
  const cells = notes.reduce((sum, note) => sum + (isWideNote(note) ? 2 : 1), 0);
  const height = Math.ceil(cells / Math.max(1, columns)) * (NOTE + GAP) - GAP + 12;
  return (
    <div className="notes-grid" style={{ containIntrinsicHeight: `auto ${height}px` }}>
      {notes.map((note) => <StickyNote key={note.id} note={note} sourceKey={sourceKey} query={query} links={links.get(note.id) ?? 0} />)}
    </div>
  );
}

/** Stands for the notes about the book among the names of its folded chapters. */
const ABOUT = "@about";

const HEADING = "sticky top-[60px] z-[2] -mx-1.5 mb-3 bg-background px-1.5 py-2";

function Heading({ children }: { children: ReactNode }) {
  return <h2 className={HEADING}>{children}</h2>;
}

/** One book: what is about it and then its chapters, each of which folds. */
export function BookWall({ notes, sourceKey, folded, onFold, searching, ...grid }: Omit<GridProps, "sourceKey"> & {
  sourceKey: string;
  /** Chapters folded away. A search looks inside them all the same. */
  folded: string[];
  onFold: (chapters: string[], fold: boolean) => void;
  searching: boolean;
}) {
  const { t } = useTranslation();
  const sections = useMemo(() => wallSections(notes, sourceKey), [notes, sourceKey]);
  return (
    <>
      {sections.map((section) => {
        const name = section.about ? t("notes:wall.about") : section.chapters.join(" · ");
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
                    <span className="text-sm font-normal tabular-nums text-foreground-subtle">{section.notes.length}</span>
                    <ChevronDown size={16} aria-hidden className={`shrink-0 text-foreground-subtle transition ${closed ? "-rotate-90" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`} />
                  </button>
                ) : <span className="flex min-h-8 items-center truncate text-base font-semibold text-foreground-muted">{label}</span>}
              </Heading>
            )}
            {!closed && <Grid notes={section.notes} sourceKey={sourceKey} {...grid} />}
          </section>
        );
      })}
    </>
  );
}

/** Every book with its first row of notes, or with all that a search found. */
export function AllBooksWall({ books, titleOf, onOpen, searching, columns, ...grid }: Omit<GridProps, "notes" | "sourceKey"> & {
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
          <Grid notes={searching ? notes : firstRow(notes, columns)} sourceKey={key} columns={columns} {...grid} />
        </section>
      ))}
    </>
  );
}

function firstRow(notes: Note[], columns: number): Note[] {
  let room = Math.max(2, columns);
  return notes.filter((note) => {
    const size = isWideNote(note) ? 2 : 1;
    if (size > room) return false;
    room -= size;
    return true;
  });
}

/** Loose notes and those of a page, with nothing to group them by. */
export function PlainWall(props: GridProps) {
  return <Grid {...props} />;
}
