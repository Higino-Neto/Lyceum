import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Note, NoteAnchor } from "../../../../core/notes";
import type { PageSpot } from "../../../../core/page-reader/look";
import { CMD_LOCATE_PASSAGES, EVT_PASSAGES_LOCATED, type PdfViewerEvent } from "../pdf-reader/pdfBridgeProtocol";
import { loadFoundPassages, saveFoundPassages, type FoundPassages } from "./pageReaderStorage";
import type { BookPagesMode } from "./useBookPages";

type Post = (type: string, payload?: Record<string, unknown>) => void;

export interface Passage {
  note: Note;
  anchor: NoteAnchor;
  /** Page (1-based) and height in points, in the pages on screen. */
  page: number;
  top: number;
  text: string;
}

const byWords = ({ locator }: NoteAnchor) => locator.format === "epub" || locator.format === "quote";

/**
 * The passages of a book's notes in the pages on screen. Those marked here know
 * their place in the text; those of the EPUB reader are looked for once, by
 * their words, and their notes are left as they are.
 */
export function usePassages(fileHash: string, pages: BookPagesMode | undefined, notes: Note[], ready: boolean, post: Post) {
  const active = Boolean(pages);
  const findSpots = pages?.findSpots;
  const findPlace = pages?.findPlace;
  const shownUrl = pages?.shownUrl;
  const [found, setFound] = useState<FoundPassages>(() => (active ? loadFoundPassages(fileHash) : {}));
  const [spots, setSpots] = useState<{ places: string[]; spots: PageSpot[] } | null>(null);
  const looking = useRef("");

  const anchors = useMemo(() => active
    ? notes.flatMap((note) => note.anchors
      .filter((anchor) => anchor.sourceKey === fileHash && anchor.excerpt?.trim() && (anchor.locator.format === "text" || byWords(anchor)))
      .map((anchor) => ({ note, anchor })))
    : [], [active, fileHash, notes]);

  const placed = useMemo(() => anchors.flatMap(({ note, anchor }) => {
    const place = anchor.locator.format === "text" ? anchor.locator.place : found[anchor.id];
    return place ? [{ note, anchor, place }] : [];
  }), [anchors, found]);

  useEffect(() => {
    if (!ready || !shownUrl) return;
    const passages = anchors
      .filter(({ anchor }) => byWords(anchor) && !(anchor.id in found))
      .map(({ anchor }) => ({ id: anchor.id, text: anchor.excerpt!, near: anchor.position }));
    const key = `${shownUrl}|${passages.map(({ id }) => id).join()}`;
    if (passages.length === 0 || looking.current === key) return;
    looking.current = key;
    post(CMD_LOCATE_PASSAGES, { url: shownUrl, passages });
  }, [anchors, found, post, ready, shownUrl]);

  useEffect(() => {
    if (!findSpots) return;
    const places = placed.map(({ place }) => place);
    if (places.length === 0) return;
    let current = true;
    void findSpots(places).then((result) => {
      if (current && result) setSpots({ places, spots: result });
    });
    return () => {
      current = false;
    };
  }, [findSpots, placed]);

  const passages = useMemo<Passage[]>(() => {
    const at = new Map(spots?.places.map((place, index) => [place, spots.spots[index]!]));
    return placed.flatMap(({ note, anchor, place }) => {
      const spot = at.get(place);
      return spot ? [{ note, anchor, page: spot.page + 1, top: spot.top, text: anchor.excerpt! }] : [];
    });
  }, [placed, spots]);

  /** Keeps the places of the passages the viewer found, in the pages it looked at. */
  const handleEvent = useCallback((event: PdfViewerEvent) => {
    if (event.type !== EVT_PASSAGES_LOCATED || event.url !== shownUrl || !findPlace) return;
    const asked = anchors.filter(({ anchor }) => byWords(anchor)).map(({ anchor }) => anchor.id);
    void Promise.all(event.found.map(async ({ id, page, top }) => [id, await findPlace({ page, top, bottom: top })] as const)).then((places) => {
      const known = new Map(places);
      setFound((previous) => {
        const next = { ...previous };
        for (const id of asked) if (!(id in next)) next[id] = known.get(id) ?? null;
        saveFoundPassages(fileHash, next);
        return next;
      });
    });
  }, [anchors, fileHash, findPlace, shownUrl]);

  return { passages, handleEvent };
}
