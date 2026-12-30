import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { isValidIsbn } from "../../../api/bookCatalogs";
import { catalogsFor, dedupeMetadataCandidates, type BookMetadataCandidate, type MetadataSearchField } from "../../../api/bookMetadataSearch";
import { fold, rankCandidates, suggestCovers } from "../../../api/metadataSuggestions";
import type { CoverCrop, CoverMode } from "../../../core/library/coverCrop";
import type { BookChange, SharedBookField } from "../../../core/library/library-books";
import { fileNameFor } from "../../../core/library/naming";
import { splitTags } from "../../../core/library/valueLists";
import { useTranslation } from "../../../i18n";
import { fieldsStoredInFile } from "../../../lib/lyceum/metadata/capabilities";
import { isDeviceBook } from "../../kindle/deviceSending";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { CATEGORY_GROUPS, categoryLabel } from "../../reading-log/categories";
import {
  canBeOwn, changedFields, fillGaps, formOf, isMixed, missingFields, optionsFor, ownAfter, patchOfFields, relevant, searchText, setShared, sharedForm, sharedOptions, takeOption,
  FIELDS, type Field, type Form, type Option, type Options, type Subject,
} from "./model";
import { fileHashOf, isGeneral, type EditorBooks } from "./openBooks";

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
  | { kind: "own"; path: string; crop?: CoverCrop; preview: string; mode: CoverMode }
  /** The one another file has. */
  | { kind: "stored"; fileHash: string; preview: string; mode: CoverMode };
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
      const own = form.isbn.trim() || await window.api.findIsbn(fileHashOf(book)).catch(() => null);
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

/** `own`: of a file next to its book, what is not the same as in the book. */
interface Values { forms: ByBook<Form>; own: ByBook<Partial<Form>> }

/** The state of the editor: what each book had, what it has now, and what the catalogs say. */
export function useEditor(given: EditorBooks) {
  const { t } = useTranslation();
  const [{ entries: initial, own: givenOwn, joining }] = useState(given);
  /** The book itself, when its files are here too. */
  const general = givenOwn ? initial.find(isGeneral) ?? null : null;
  const generalHash = general?.fileHash;
  const isFile = useCallback((book: BookWithThumbnail) => generalHash !== undefined && book.fileHash !== generalHash, [generalHash]);
  const start = useMemo<Values>(() => {
    const forms = Object.fromEntries(initial.filter((book) => !isFile(book)).map((book) => [book.fileHash, formOf(book)]));
    const own = Object.fromEntries(initial.filter(isFile).map((book) => {
      const form = formOf(book);
      return [book.fileHash, Object.fromEntries((givenOwn?.[book.fileHash]?.fields ?? []).map((field) => [field, form[field]]))];
    }));
    return { forms, own };
  }, [givenOwn, initial, isFile]);
  const resolve = useCallback(({ forms, own }: Values): ByBook<Form> => (generalHash === undefined ? forms
    : { ...forms, ...Object.fromEntries(Object.entries(own).map(([hash, values]) => [hash, { ...forms[generalHash]!, ...values }])) }), [generalHash]);
  const before = useMemo(() => resolve(start), [resolve, start]);
  const [books, setBooks] = useState(initial);
  const [values, setValues] = useState(start);
  const forms = useMemo(() => resolve(values), [resolve, values]);
  /** Files whose cover goes back to the one of the book. */
  const [coverLinks, setCoverLinks] = useState<ReadonlySet<string>>(new Set());
  const [covers, setCovers] = useState<ByBook<CoverChoice | undefined>>({});
  const [thumbnails, setThumbnails] = useState<ByBook<string | undefined>>(() => Object.fromEntries(initial.map((book) => [book.fileHash, book.thumbnail])));
  const [names, setNames] = useState<ByBook<NameChoice | undefined>>({});
  const [found, setFound] = useState<ByBook<Found | undefined>>({});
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

  const one = books.length === 1 ? books[0]! : books.find((book) => book.fileHash === scope) ?? general ?? (joining ? books[0] ?? null : null);
  const chosen = useMemo(() => (one ? [one] : books), [books, one]);
  const now = useMemo(() => chosen.map((book) => forms[book.fileHash]!), [chosen, forms]);
  const original = useMemo(() => sharedForm(chosen.map((book) => before[book.fileHash]!)), [before, chosen]);
  const form = useMemo(() => sharedForm(now), [now]);
  const options = useMemo<Options>(() => {
    const each = chosen.map((book) => optionsFor(forms[book.fileHash]!, before[book.fileHash]!, (found[book.fileHash] ?? (generalHash ? found[generalHash] : undefined))?.candidates ?? [], subjects));
    const [first] = each;
    if (one && first && joining) {
      // What the files say comes before what the catalogs do.
      for (const [name, said] of Object.entries(joining.options[one.fileHash] ?? {})) {
        const field = name as Field;
        const held = new Set((field === "subject" ? splitTags(now[0]!.subject) : [now[0]![field]]).map(fold));
        const mine = said.filter(({ value }) => !held.has(fold(value)));
        first[field] = [...mine, ...(first[field] ?? []).filter(({ value }) => !mine.some((option) => option.value === value))];
      }
    }
    return one ? each[0]! : sharedOptions(now, each, subjects);
  }, [before, chosen, forms, found, generalHash, joining, now, one, subjects]);
  const filled = useMemo(() => Object.fromEntries(chosen.map((book) => {
    const result = found[book.fileHash];
    const current = forms[book.fileHash]!;
    return [book.fileHash, result ? fillBook(book, current, result, subjects, Boolean(one)) : current];
  })), [chosen, forms, found, one, subjects]);
  const gaps = chosen.reduce((sum, book) => sum + changedFields(forms[book.fileHash]!, filled[book.fileHash]!).length, 0);

  const write = (old: Values, next: ByBook<Form>): Values => {
    const result: Values = { forms: { ...old.forms }, own: { ...old.own } };
    for (const [hash, form] of Object.entries(next)) {
      const own = old.own[hash];
      if (!own || !generalHash) {
        result.forms[hash] = form;
        continue;
      }
      result.own[hash] = ownAfter(old.forms[generalHash]!, own, form);
      result.forms[generalHash] = { ...result.forms[generalHash]!, rating: form.rating };
    }
    return result;
  };
  const change = (next: (form: Form, book: BookWithThumbnail) => Form) => setValues((old) => {
    const current = resolve(old);
    return write(old, Object.fromEntries(chosen.map((book) => [book.fileHash, next(current[book.fileHash]!, book)])));
  });
  /** What was changed here. A file does not answer for what it takes from the book. */
  const changedIn = (book: BookWithThumbnail): Field[] => {
    const own = values.own[book.fileHash];
    const old = start.own[book.fileHash];
    return own && old ? FIELDS.filter((field) => own[field]?.trim() !== old[field]?.trim()) : changedFields(before[book.fileHash]!, forms[book.fileHash]!);
  };
  /** Takes away what a file has of its own in a field, or gives it back what it had. */
  const setOwn = (book: BookWithThumbnail, field: Field, value: string | undefined) => setValues((old) => {
    const own = { ...old.own[book.fileHash] };
    if (value === undefined) delete own[field];
    else own[field] = value;
    return { ...old, own: { ...old.own, [book.fileHash]: own } };
  });
  const hasOwnCover = (book: BookWithThumbnail) => isFile(book)
    && (Boolean(covers[book.fileHash]) || (Boolean(givenOwn?.[book.fileHash]?.cover) && !coverLinks.has(book.fileHash)));
  /** The file goes by the title when this one changes, unless the user names it. */
  const nameOf = (book: BookWithThumbnail) => {
    const choice = names[book.fileHash];
    if (choice && choice !== "title") return choice.typed;
    const title = forms[book.fileHash]!.title.trim();
    return choice === "title" || title !== before[book.fileHash]!.title.trim() ? fileNameFor(title) || baseName(book) : baseName(book);
  };
  // The Kindle keeps the reading place of a book by the name of its file.
  const isRenamed = (book: BookWithThumbnail) => !isGeneral(book) && !joining && !isDeviceBook(book.fileHash) && Boolean(book.filePath && fileNameFor(nameOf(book))) && nameOf(book) !== baseName(book);
  const changesOf = (book: BookWithThumbnail) =>
    changedIn(book).length + Number(Boolean(covers[book.fileHash])) + Number(coverLinks.has(book.fileHash)) + Number(isRenamed(book));
  const queryOf = (book: BookWithThumbnail) => searchText(forms[book.fileHash]!.title);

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

  // What is missing is missing in the book: it is filled there.
  const missing = chosen.filter((book) => !isFile(book) && missingFields(forms[book.fileHash]!) > 0);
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
    if (some) setValues((old) => write(old, next));
    else if (chosen.some((book) => results[book.fileHash])) toast(t("library:metadata.nothingToFill"));
  };

  return {
    canEdit: (field: Field) => chosen.every((book) => fits(book, field)),
    books, chosen, one, form, original, options, subjects, thumbnails, covers, forms, gaps: one && isFile(one) ? 0 : gaps, canFill: !(one && isFile(one)) && (gaps > 0 || missing.length > 0), progress, searching, changesOf, search, nameOf, isRenamed,
    changed: books.filter((book) => changesOf(book) > 0),
    before,
    general, isFile, joining,
    /** What the file in sight has of its own, and what it takes from the book. */
    isOwn: (field: Field) => Boolean(one && values.own[one.fileHash]?.[field] !== undefined),
    canLink: (field: Field) => Boolean(one && isFile(one) && canBeOwn(field)),
    generalValue: (field: Field) => (generalHash ? values.forms[generalHash]![field] : ""),
    link: (field: Field) => { if (one) setOwn(one, field, undefined); },
    /** With the book in sight: the files that have another value here. */
    differing: (field: Field) => (one && one === general ? books.filter((book) => values.own[book.fileHash]?.[field] !== undefined) : []),
    ownCount: (book: BookWithThumbnail) => Object.keys(values.own[book.fileHash] ?? {}).length + Number(hasOwnCover(book)),
    hasOwnCover,
    linkCover: (book: BookWithThumbnail) => {
      setCovers((old) => ({ ...old, [book.fileHash]: undefined }));
      if (givenOwn?.[book.fileHash]?.cover) setCoverLinks((old) => new Set(old).add(book.fileHash));
    },
    /** The cover a book had, or the one a file takes from its book. */
    coverOf: (book: BookWithThumbnail) => {
      const hash = isFile(book) && !hasOwnCover(book) ? generalHash! : book.fileHash;
      return hash === book.fileHash ? thumbnails[hash] : covers[hash]?.preview ?? thumbnails[hash];
    },
    /** What to write, but the cover and the name of the file. */
    changeOf: (book: BookWithThumbnail): BookChange => {
      const fields = changedIn(book);
      const form = forms[book.fileHash]!;
      if (!isFile(book)) return { fileHash: fileHashOf(book), patch: patchOfFields(form, fields, subjects), scope: "book" };
      const kept = fields.filter((field) => values.own[book.fileHash]![field] !== undefined);
      const attach: SharedBookField[] = fields.filter((field) => !kept.includes(field)).flatMap((field) => (
        field === "rating" ? [] : field === "mainSubject" ? [field, "mainSubjectLabel"] : [field]));
      if (coverLinks.has(book.fileHash) && !covers[book.fileHash]) attach.push("thumbnailPath");
      return { fileHash: book.fileHash, patch: patchOfFields(form, kept, subjects), scope: "file", attach };
    },
    select: setScope,
    webCovers: one ? suggestCovers((found[one.fileHash] ?? (generalHash ? found[generalHash] : undefined))?.candidates ?? []) : [],
    setCover: (book: BookWithThumbnail, cover: CoverChoice | undefined) => setCovers((old) => ({ ...old, [book.fileHash]: cover })),
    baseName,
    setName: (book: BookWithThumbnail, choice: NameChoice | undefined) => setNames((old) => ({ ...old, [book.fileHash]: choice })),
    /** The books differ here. */
    mixed: (field: Field) => isMixed(now, field),
    isChanged: (field: Field) => chosen.some((book) => changedIn(book).includes(field)),
    set: (field: Field, value: string) => change((current) => (one ? { ...current, [field]: value } : setShared(current, field, value, form))),
    take: (field: Field, option: Option) => change((current) => takeOption(current, field, option)),
    undo: (field: Field) => {
      if (one && isFile(one)) setOwn(one, field, start.own[one.fileHash]?.[field]);
      else change((current, book) => ({ ...current, [field]: before[book.fileHash]![field] }));
    },
    fill,
    leaveOut: (book: BookWithThumbnail) => {
      setBooks((old) => old.filter((other) => other !== book));
      if (scope === book.fileHash) setScope(null);
    },
    reset: () => { setValues(start); setCovers({}); setCoverLinks(new Set()); setNames({}); },
  };
}
export type Editor = ReturnType<typeof useEditor>;

export const EditorContext = createContext<Editor | null>(null);
export function useEditorContext(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("Outside of the metadata editor");
  return editor;
}
