import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { marksToPrint, type BookPaper, type MarkedNote, type PaperPlan } from "./bookMarks";
import type { CollectedCopy, CopyMark } from "./pdfBridgeProtocol";

/** A picture of a page; null when it cannot be drawn. */
export type PreviewPage = (page: number, plain: boolean, edits?: boolean) => Promise<string | null>;

/** Pictures of the pages asked for, drawn one at a time. */
export function usePagePictures(pages: number[], draw: (page: number) => Promise<string | null>) {
  const [pictures, setPictures] = useState<Record<number, string | null>>({});
  const drawer = useRef(draw);
  const known = useRef(pictures);
  known.current = pictures;
  const wanted = pages.join(",");
  useEffect(() => {
    let current = true;
    if (drawer.current !== draw) {
      drawer.current = draw;
      known.current = {};
      setPictures({});
    }
    void (async () => {
      for (const page of wanted.split(",").filter(Boolean).map(Number)) {
        if (!current) return;
        if (known.current[page]) continue;
        const picture = await draw(page);
        if (current) setPictures((before) => ({ ...before, [page]: picture }));
      }
    })();
    return () => { current = false; };
  }, [draw, wanted]);
  return pictures;
}

interface PageDrawing {
  plan: PaperPlan;
  paper: BookPaper;
  /** The PDF with the pages on screen, for a book that is not one. */
  pagesFile?: (plain?: boolean) => Promise<string | null>;
  previewPage: PreviewPage;
  /** With what was drawn or written and not saved. */
  edits?: boolean;
}

/** Draws a page as it will be in the file, before its marks and paper. */
export function usePageDrawing({ plan, paper, pagesFile, previewPage, edits = false }: PageDrawing) {
  // On screen the pages have the paper of the look; in the file, what was asked for.
  const elsewhere = plan.plain && paper.paper !== "white" ? pagesFile : undefined;
  return useCallback(async (number: number) => {
    const file = await elsewhere?.(true).catch(() => null);
    return file ? window.api.previewPrintPage(file, number) : previewPage(number, plan.plain, edits);
  }, [edits, elsewhere, plan.plain, previewPage]);
}

/** The boxes of the marks, found once in the text of the pages. */
export function useMarkBoxes(fileHash: string, marked: MarkedNote[], collect: (marks: CopyMark[], edits: boolean) => Promise<CollectedCopy>) {
  return useQuery({
    queryKey: ["print-marks", fileHash, marked.map(({ note, mark }) => `${note.id}:${note.color}:${mark.page}`).join()],
    queryFn: async () => marksToPrint(marked, await collect(marked.map(({ mark }) => mark), false)),
    enabled: marked.length > 0,
    staleTime: 0,
  });
}
