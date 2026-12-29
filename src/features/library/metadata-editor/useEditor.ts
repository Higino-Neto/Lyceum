import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { isValidIsbn } from "../../../api/bookCatalogs";
import { catalogsFor, dedupeMetadataCandidates, type BookMetadataCandidate, type MetadataSearchField } from "../../../api/bookMetadataSearch";
import { rankCandidates, suggestCovers } from "../../../api/metadataSuggestions";
import type { CoverCrop, CoverMode } from "../../../core/library/coverCrop";
import { fileNameFor } from "../../../core/library/naming";
import { useTranslation } from "../../../i18n";
import { fieldsStoredInFile } from "../../../lib/lyceum/metadata/capabilities";
import { isDeviceBook } from "../../kindle/deviceSending";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { CATEGORY_GROUPS, categoryLabel } from "../../reading-log/categories";
import {
  changedFields, fillGaps, formOf, isMixed, missingFields, optionsFor, relevant, searchText, setShared, sharedForm, sharedOptions, takeOption,
  type Field, type Form, type Option, type Options, type Subject,
} from "./model";

/** Each book asks a dozen catalogs. */
const SEARCHES_AT_ONCE = 2;
const RESULTS_PER_CATALOG = 18;
const THUMBNAILS_PER_REQUEST = 96;

/** The slowest catalogs are not waited for: what they bring joins the rest when it comes. */
const PATIENCE_MS = 7000;

/** `path`: the image on the disk, at its full size. An `image` with a `url` is one of the web that was adjusted. */
export type CoverChoice =
  | { kind: "web"; url: string; preview: string; mode: CoverMode }
  | { kind: "image"; path: string; crop: CoverCrop; preview: string; mode: CoverMode; url?: string }
  | { kind: "own"; path: string; crop?: CoverCrop; preview: string; mode: CoverMode };
interface Found { query: string; candidates: BookMetadataCandidate[] }
type ByBook<T> = Record<string, T>;

/** Asks each catalog on its own and tells what they have as they answer. Whether any of them did. */
async function askCatalogs(query: string, field: MetadataSearchField, onFound: (all: BookMetadataCandidate[]) => void): Promise<boolean> {
  let all: BookMetadataCandidate[] = [];
  const answers = await Promise.all(catalogsFor(field).map(async (source) => {
    const response = await window.api.searchBookMetadata(source, query, field, RESULTS_PER_CATALOG).catch(() => null);
    if (!response?.success || response.warnings.length > 0) return false;
    if (response.results.length > 0) {
      all = rankCandidates(dedupeMetadataCandidates([...all, ...response.results]), query, field);
      onFound(all);
    }
    return true;
  }));
  return answers.includes(true);
}

/** What was typed, plus the ISBN of the book: it settles which edition this is. */
async function searchBook(book: BookWithThumbnail, form: Form, query: string, onFound: (found: Found) => void): Promise<{ answered: boolean; any: boolean }> {
  let byIsbn: BookMetadataCandidate[] = [];
  let byText: BookMetadataCandidate[] = [];
  let any = false;
  const tell = () => {
    const unique = new Map([...byIsbn, ...byText].map((candidate) => [`${candidate.source}:${candidate.id}`, candidate]));
    if (unique.size === 0) return;
    any = true;
    onFound({ query, candidates: [...unique.values()] });
  };
  const askIsbn = (isbn: string) => askCatalogs(isbn, "isbn", (all) => { byIsbn = all; tell(); });
  if (isValidIsbn(query)) return { answered: await askIsbn(query), any };
  const [answered] = await Promise.all([
    askCatalogs(query, "title", (all) => { byText = relevant(form, query, all); tell(); }),
    (async () => {
      const own = form.isbn.trim() || await window.api.findIsbn(book.fileHash).catch(() => null);
      if (own && isValidIsbn(own)) await askIsbn(own);
    })(),
  ]);
  if (!any) await askCatalogs(query, "author", (all) => { byText = all; tell(); });
  return { answered, any };
}

/** A device has only the file, so what does not fit in it cannot be changed. */
const fits = (book: BookWithThumbnail, field: Field) =>
  !isDeviceBook(book.fileHash) || fieldsStoredInFile(book.fileType).some((stored) => stored === field);
/** The gaps of a book filled, except for what it has no place for. */
function fillBook(book: BookWithThumbnail, form: Form, found: Found, subjects: readonly Subject[], trusting: boolean): Form {
  const next = fillGaps(form, found.query, found.candidates, subjects, trusting);
  for (const field of changedFields(form, next)) if (!fits(book, field)) next[field] = form[field];
  return next;
}

/** The name of the file without its extension. */
const baseName = (book: BookWithThumbnail) => (book.filePath?.split(/[/\\]/).pop() ?? "").replace(/\.[a-z0-9]{1,5}$/i, "");
/** A name typed by the user, or the title whatever it is. Neither: the title once it changes. */
type NameChoice = { typed: string } | "title";

/** The state of the editor: what each book had, what it has now, and what the catalogs say. */
export function useEditor(given: readonly BookWithThumbnail[]) {
  const { t } = useTranslation();
  const [initial] = useState(given);
  const before = useMemo<ByBook<Form>>(() => Object.fromEntries(initial.map((book) => [book.fileHash, formOf(book)])), [initial]);
  const [books, setBooks] = useState(initial);
  const [forms, setForms] = useState(before);
  const [covers, setCovers] = useState<ByBook<CoverChoice | undefined>>({});
  const [thumbnails, setThumbnails] = useState<ByBook<string | undefined>>(() => Object.fromEntries(initial.map((book) => [book.fileHash, book.thumbnail])));
  const [names, setNames] = useState<ByBook<NameChoice | undefined>>({});
  const [found, setFound] = useState<ByBook<Found | undefined>>({});
  const [queries, setQueries] = useState<ByBook<string | undefined>>({});
  const [searching, setSearching] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  const alive = useRef(true);
  /** The last search of each book: a late answer of another one is dropped. */
  const searches = useRef<ByBook<symbol>>({});
  const latest = useRef({ forms, found });
  latest.current.forms = forms;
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
    return [book.fileHash, result ? fillBook(book, current, result, subjects, Boolean(one)) : current];
  })), [chosen, forms, found, one, subjects]);
  const gaps = chosen.reduce((sum, book) => sum + changedFields(forms[book.fileHash]!, filled[book.fileHash]!).length, 0);

  const change = (next: (form: Form, book: BookWithThumbnail) => Form) =>
    setForms((old) => ({ ...old, ...Object.fromEntries(chosen.map((book) => [book.fileHash, next(old[book.fileHash]!, book)])) }));
  /** The file goes by the title when this one changes, unless the user names it. */
  const nameOf = (book: BookWithThumbnail) => {
    const choice = names[book.fileHash];
    if (choice && choice !== "title") return choice.typed;
    const title = forms[book.fileHash]!.title.trim();
    return choice === "title" || title !== before[book.fileHash]!.title.trim() ? fileNameFor(title) || baseName(book) : baseName(book);
  };
  // The Kindle keeps the reading place of a book by the name of its file.
  const isRenamed = (book: BookWithThumbnail) => !isDeviceBook(book.fileHash) && Boolean(book.filePath && fileNameFor(nameOf(book))) && nameOf(book) !== baseName(book);
  const changesOf = (book: BookWithThumbnail) =>
    changedFields(before[book.fileHash]!, forms[book.fileHash]!).length + Number(Boolean(covers[book.fileHash])) + Number(isRenamed(book));
  const queryOf = (book: BookWithThumbnail) => queries[book.fileHash] ?? searchText(before[book.fileHash]!.title);

  const search = async (asked: readonly BookWithThumbnail[] = chosen) => {
    const waiting = asked.filter((book) => queryOf(book).trim().length >= 2 && !searching.has(book.fileHash));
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
          const turn = Symbol(fileHash);
          searches.current[fileHash] = turn;
          const whole = searchBook(book, forms[fileHash]!, queryOf(book).trim(), (result) => {
            if (!alive.current || searches.current[fileHash] !== turn) return;
            latest.current.found = { ...latest.current.found, [fileHash]: result };
            setFound(latest.current.found);
          });
          const result = await Promise.race([whole, new Promise<null>((resolve) => setTimeout(resolve, PATIENCE_MS, null))]);
          if (result && !result.answered) failed += 1;
          else if (result ? !result.any : latest.current.found[fileHash] === undefined) nothing += 1;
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

  const missing = chosen.filter((book) => missingFields(forms[book.fileHash]!) > 0);
  /** Looks for what was not searched yet, then fills. */
  const fill = async () => {
    const unknown = missing.filter((book) => !found[book.fileHash]);
    if (unknown.length > 0) await search(unknown);
    if (!alive.current) return;
    const { forms: current, found: results } = latest.current;
    const next = Object.fromEntries(chosen.flatMap((book) => {
      const result = results[book.fileHash];
      return result ? [[book.fileHash, fillBook(book, current[book.fileHash]!, result, subjects, Boolean(one))]] : [];
    }));
    const some = Object.entries(next).some(([hash, form]) => changedFields(current[hash]!, form).length > 0);
    if (some) setForms((old) => ({ ...old, ...next }));
    else if (chosen.some((book) => results[book.fileHash])) toast(t("library:metadata.nothingToFill"));
  };

  return {
    canEdit: (field: Field) => chosen.every((book) => fits(book, field)),
    books, chosen, one, form, original, options, subjects, thumbnails, covers, forms, gaps, canFill: gaps > 0 || missing.length > 0, progress, searching, changesOf, search, nameOf, isRenamed,
    changed: books.filter((book) => changesOf(book) > 0),
    before,
    select: setScope,
    query: one ? queryOf(one) : "",
    setQuery: (query: string) => { if (one) setQueries((old) => ({ ...old, [one.fileHash]: query })); },
    webCovers: one ? suggestCovers(found[one.fileHash]?.candidates ?? []) : [],
    setCover: (book: BookWithThumbnail, cover: CoverChoice | undefined) => setCovers((old) => ({ ...old, [book.fileHash]: cover })),
    baseName,
    setName: (book: BookWithThumbnail, choice: NameChoice | undefined) => setNames((old) => ({ ...old, [book.fileHash]: choice })),
    /** The books differ here. */
    mixed: (field: Field) => isMixed(now, field),
    isChanged: (field: Field) => chosen.some((book) => forms[book.fileHash]![field].trim() !== before[book.fileHash]![field].trim()),
    set: (field: Field, value: string) => change((current) => (one ? { ...current, [field]: value } : setShared(current, field, value, form))),
    take: (field: Field, option: Option) => change((current) => takeOption(current, field, option)),
    undo: (field: Field) => change((current, book) => ({ ...current, [field]: before[book.fileHash]![field] })),
    fill,
    leaveOut: (book: BookWithThumbnail) => {
      setBooks((old) => old.filter((other) => other !== book));
      if (scope === book.fileHash) setScope(null);
    },
    reset: () => { setForms(before); setCovers({}); setNames({}); },
  };
}
export type Editor = ReturnType<typeof useEditor>;

export const EditorContext = createContext<Editor | null>(null);
export function useEditorContext(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("Outside of the metadata editor");
  return editor;
}
