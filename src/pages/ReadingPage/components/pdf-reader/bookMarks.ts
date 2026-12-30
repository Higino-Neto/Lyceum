import { isHighlightOnly, type Note, writtenText } from "../../../../core/notes";
import { isLightPaper, paperColors, type PagePaper } from "../../../../core/page-reader/look";
import { NOTE_SWATCHES } from "../../../../features/notes/noteColors";
import type { CollectedCopy, CopyMark } from "./pdfBridgeProtocol";

/** A note with the passage it marks, in the pages on screen. */
export interface MarkedNote { note: Note; mark: CopyMark }

export const writtenIn = (note: Note) => (isHighlightOnly(note) ? undefined : [note.title, writtenText(note.body).trim()].filter(Boolean).join("\n\n"));

/** One highlight for each page a passage goes through. */
export function marksToPrint(marked: MarkedNote[], copy: CollectedCopy | null) {
  return marked.flatMap(({ note }, index) => {
    const rects = copy?.marks[index] ?? [];
    return [...new Set(rects.map((rect) => rect.page))].map((page, part) => ({
      page,
      color: NOTE_SWATCHES[note.color],
      rects: rects.filter((rect) => rect.page === page).map(({ left, top, width, height }) => ({ left, top, width, height })),
      note: part === 0 ? writtenIn(note) : undefined,
    }));
  });
}

export interface BookPaper {
  paper: PagePaper;
  /** It is in the file already, from an earlier copy. */
  inFile: boolean;
  /** Colour of the pages themselves, taken out when another paper is chosen. */
  tint: string | null;
}

export interface PaperPlan {
  /** From the pages without the paper an earlier copy printed. */
  plain: boolean;
  paper?: { color: string; dark: boolean } | null;
  bleach?: { color: string; dark: boolean };
}

/**
 * How to give a PDF the paper on screen, or white. The pages Lyceum sets come on
 * white with the colour as a layer; only on dark ones is it part of the pages,
 * for the pictures to keep their colours.
 */
export function paperToPrint({ paper, inFile, tint }: BookPaper, wanted: boolean, setPages: boolean): PaperPlan {
  const color = paperColors(paper).paper;
  const dark = !isLightPaper(color);
  if (wanted && ((setPages && dark) || inFile)) return { plain: false, paper: undefined, bleach: undefined };
  return { plain: true, bleach: tint ? { color: tint, dark: !isLightPaper(tint) } : undefined, paper: wanted && paper !== "white" ? { color, dark } : null };
}
