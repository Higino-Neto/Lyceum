import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { isValidIsbn } from "../../../api/bookCatalogs";
import type { BookMetadataCandidate } from "../../../api/bookMetadataSearch";
import { suggestCovers } from "../../../api/metadataSuggestions";
import type { CoverCrop } from "../../../core/library/coverCrop";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { CATEGORY_GROUPS, categoryLabel } from "../../reading-log/categories";
import {
  changedFields, fillGaps, formOf, isMixed, optionsFor, relevant, searchText, setShared, sharedForm, sharedOptions, takeOption,
  type Field, type Form, type Option, type Options, type Subject,
} from "./model";

/** Each book asks a dozen catalogs. */
const SEARCHES_AT_ONCE = 2;
const RESULTS_PER_CATALOG = 18;
const THUMBNAILS_PER_REQUEST = 96;

export type CoverMode = "replace" | "prepend";
export type CoverChoice =
  | { kind: "web"; url: string; preview: string; mode: CoverMode }
  | { kind: "image"; path: string; crop: CoverCrop; preview: string; mode: CoverMode };
interface Found { query: string; candidates: BookMetadataCandidate[] }
type ByBook<T> = Record<string, T>;

async function askCatalogs(query: string, field: "title" | "author" | "isbn"): Promise<BookMetadataCandidate[]> {
  const response = await window.api.searchBookMetadata("all", query, field, RESULTS_PER_CATALOG);
  if (!response.success) throw new Error(response.error);
  return response.results;
}

/** What was typed, plus the ISBN of the book: it settles which edition this is. */
async function searchBook(book: BookWithThumbnail, form: Form, query: string): Promise<Found> {
  if (isValidIsbn(query)) return { query, candidates: await askCatalogs(query, "isbn") };
  const own = form.isbn.trim() || await window.api.findIsbn(book.fileHash).catch(() => null);
  const [byIsbn, byTitle] = await Promise.all([
    own && isValidIsbn(own) ? askCatalogs(own, "isbn").catch(() => []) : [],
    askCatalogs(query, "title"),
  ]);
  let candidates = [...byIsbn, ...relevant(form, query, byTitle)];
  if (candidates.length === 0) candidates = await askCatalogs(query, "author");
  const unique = new Map(candidates.map((candidate) => [`${candidate.source}:${candidate.id}`, candidate]));
  return { query, candidates: [...unique.values()] };
}

/** The state of the editor: what each book had, what it has now, and what the catalogs say. */
export function useEditor(given: readonly BookWithThumbnail[]) {
  const { t } = useTranslation();
  const [initial] = useState(given);
  const before = useMemo<ByBook<Form>>(() => Object.fromEntries(initial.map((book) => [book.fileHash, formOf(book)])), [initial]);
  const [books, setBooks] = useState(initial);
  const [forms, setForms] = useState(before);
  const [covers, setCovers] = useState<ByBook<CoverChoice | undefined>>({});
  const [thumbnails, setThumbnails] = useState<ByBook<string | undefined>>(() => Object.fromEntries(initial.map((book) => [book.fileHash, book.thumbnail])));
  const [found, setFound] = useState<ByBook<Found | undefined>>({});
  const [queries, setQueries] = useState<ByBook<string | undefined>>({});
  const [searching, setSearching] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const waiting = initial.filter((book) => !book.thumbnail && book.thumbnailPath);
    void (async () => {
      for (let start = 0; start < waiting.length && alive.current; start += THUMBNAILS_PER_REQUEST) {
        const part = waiting.slice(start, start + THUMBNAILS_PER_REQUEST);
        const images: Record<string, string | null> = await window.api.getThumbnails(part.map((book) => book.thumbnailPath!)).catch(() => ({}));
        if (alive.current) setThumbnails((old) => ({ ...old, ...Object.fromEntries(part.map((book) => [book.fileHash, images[book.thumbnailPath!] ?? undefined])) }));
      }
    })();
  }, [initial]);

  const subjects = useMemo<Subject[]>(
    () => CATEGORY_GROUPS.flatMap((group) => Object.keys(group.names).map((id) => ({ id, label: categoryLabel(id, t) }))), [t]);

  const one = books.length === 1 ? books[0]! : books.find((book) => book.fileHash === scope) ?? null;
  const chosen = useMemo(() => (one ? [one] : books), [books, one]);
  const now = useMemo(() => chosen.map((book) => forms[book.fileHash]!), [chosen, forms]);
  const original = useMemo(() => sharedForm(chosen.map((book) => before[book.fileHash]!)), [before, chosen]);
  const form = useMemo(() => sharedForm(now), [now]);
  const options = useMemo<Options>(() => {
    const each = chosen.map((book) => optionsFor(forms[book.fileHash]!, before[book.fileHash]!, found[book.fileHash]?.candidates ?? [], subjects));
    return one ? each[0]! : sharedOptions(now, each, subjects);
  }, [before, chosen, forms, found, now, one, subjects]);
  const filled = useMemo(() => Object.fromEntries(chosen.map((book) => {
    const result = found[book.fileHash];
    const current = forms[book.fileHash]!;
    return [book.fileHash, result ? fillGaps(current, result.query, result.candidates, subjects) : current];
  })), [chosen, forms, found, subjects]);
  const gaps = chosen.reduce((sum, book) => sum + changedFields(forms[book.fileHash]!, filled[book.fileHash]!).length, 0);

  const change = (next: (form: Form, book: BookWithThumbnail) => Form) =>
    setForms((old) => ({ ...old, ...Object.fromEntries(chosen.map((book) => [book.fileHash, next(old[book.fileHash]!, book)])) }));
  const changesOf = (book: BookWithThumbnail) =>
    changedFields(before[book.fileHash]!, forms[book.fileHash]!).length + Number(Boolean(covers[book.fileHash]));
  const queryOf = (book: BookWithThumbnail) => queries[book.fileHash] ?? searchText(before[book.fileHash]!.title);

  const search = async () => {
    const waiting = chosen.filter((book) => queryOf(book).trim().length >= 2 && !searching.has(book.fileHash));
    if (waiting.length === 0 || progress) return;
    let done = 0;
    let nothing = 0;
    let failed = 0;
    setProgress({ done, total: waiting.length });
    setSearching(new Set(waiting.map((book) => book.fileHash)));
    const queue = [...waiting];
    const work = async () => {
      for (let book = queue.shift(); book && alive.current; book = queue.shift()) {
        const { fileHash } = book;
        try {
          const result = await searchBook(book, forms[fileHash]!, queryOf(book).trim());
          if (result.candidates.length === 0) nothing += 1;
          if (alive.current) setFound((old) => ({ ...old, [fileHash]: result }));
        } catch {
          failed += 1;
        }
        done += 1;
        if (!alive.current) return;
        setProgress({ done, total: waiting.length });
        setSearching((old) => new Set([...old].filter((hash) => hash !== fileHash)));
      }
    };
    await Promise.all(Array.from({ length: SEARCHES_AT_ONCE }, work));
    if (!alive.current) return;
    setProgress(null);
    if (failed === waiting.length) toast.error(t("library:metadata.searchFailed"));
    else if (nothing + failed === waiting.length) toast(t("library:metadata.noResults"));
  };

  return {
    books, chosen, one, form, original, options, subjects, thumbnails, covers, forms, gaps, progress, searching, changesOf, search,
    changed: books.filter((book) => changesOf(book) > 0),
    before,
    select: setScope,
    query: one ? queryOf(one) : "",
    setQuery: (query: string) => { if (one) setQueries((old) => ({ ...old, [one.fileHash]: query })); },
    webCovers: one ? suggestCovers(found[one.fileHash]?.candidates ?? []) : [],
    setCover: (book: BookWithThumbnail, cover: CoverChoice | undefined) => setCovers((old) => ({ ...old, [book.fileHash]: cover })),
    setThumbnail: (book: BookWithThumbnail, image: string) => setThumbnails((old) => ({ ...old, [book.fileHash]: image })),
    /** The books differ here. */
    mixed: (field: Field) => isMixed(now, field),
    isChanged: (field: Field) => chosen.some((book) => forms[book.fileHash]![field].trim() !== before[book.fileHash]![field].trim()),
    set: (field: Field, value: string) => change((current) => (one ? { ...current, [field]: value } : setShared(current, field, value, form))),
    take: (field: Field, option: Option) => change((current) => takeOption(current, field, option)),
    undo: (field: Field) => change((current, book) => ({ ...current, [field]: before[book.fileHash]![field] })),
    fill: () => change((_, book) => filled[book.fileHash]!),
    leaveOut: (book: BookWithThumbnail) => {
      setBooks((old) => old.filter((other) => other !== book));
      if (scope === book.fileHash) setScope(null);
    },
    reset: () => { setForms(before); setCovers({}); },
  };
}
export type Editor = ReturnType<typeof useEditor>;

export const EditorContext = createContext<Editor | null>(null);
export function useEditorContext(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("Outside of the metadata editor");
  return editor;
}
