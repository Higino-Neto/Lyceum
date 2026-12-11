import { useMemo, useRef, useState, useEffect, type ReactNode } from "react";
import toast from "react-hot-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CalendarDays, Check, ChevronDown, Clock3, Edit3, Loader2, Minus, Plus, Search, Tags, Trash2, X } from "lucide-react";
import MobileAccountGate from "./MobileAccountGate";
import MobileQueryError from "./MobileQueryError";
import { MobileFieldFrame, MobileInput, MobileSelect } from "./MobileControls";
import { createReadingEntry, deleteReadingEntry, getCategories, isAccountQueryEnabled, getUserReadings, getOrCreateBookRecord, updateReadingEntry, type Category, type ReadingEntry } from "../api/database";
import { formatReadingMinutes, toLocalIsoDate } from "./mobileReadingStats";
import { getActiveLocale, translate, useTranslation } from "../i18n";
import type { MobileBook } from "./types";
import { queueReadingEntry } from "./sessions/sessionService";
import { pickCategoryId } from "./sessions/sessionSync";
import { bookKey, isNetworkFailure, rememberedCategory, rememberEntry, suggestedStartPage } from "./readingEntryMemory";

interface Props { books: MobileBook[]; sessionEmail: string | null; selectedBook?: MobileBook | null; onOpenProfile: () => void }
interface Draft { sourceName: string; localBookId: string; remoteBookId: string; pages: string; minutes: string; date: string; categoryId: string; fromPage: string; toPage: string }
type Field = keyof Draft;
type Errors = Partial<Record<"sourceName" | "pages" | "minutes" | "date" | "categoryId", string>>;

const today = () => toLocalIsoDate(new Date());
const yesterday = () => { const date = new Date(); date.setDate(date.getDate() - 1); return toLocalIsoDate(date); };
const emptyDraft = (book?: MobileBook | null): Draft => ({ sourceName: book?.title || "", localBookId: book?.id || "", remoteBookId: "", pages: "", minutes: "", date: today(), categoryId: "", fromPage: book ? suggestedStartPage(bookKey(book.title)) ?? "" : "", toPage: "" });
const draftKey = (email: string | null) => `lyceum-mobile-reading-draft:${email?.toLowerCase() || "anonymous"}`;
function restoredDraft(email: string | null, book?: MobileBook | null, books: MobileBook[] = []): Draft {
  if (book) return emptyDraft(book);
  try { const saved = JSON.parse(localStorage.getItem(draftKey(email)) || "null") as Partial<Draft> | null; if (saved && typeof saved.sourceName === "string") return { ...emptyDraft(), ...saved }; } catch { /* Invalid old draft. */ }
  // Nothing in progress: start with the book read most recently.
  const recent = [...books].filter((item) => item.lastOpenedAt).sort((a, b) => String(b.lastOpenedAt).localeCompare(String(a.lastOpenedAt)))[0];
  return emptyDraft(recent);
}
function categoryForBook(book: MobileBook, categories: Category[]) { const remembered = rememberedCategory(bookKey(book.title)); if (remembered && categories.some((item) => item.id === remembered)) return remembered; return categories.find((item) => item.name.toLocaleLowerCase(getActiveLocale()) === book.category?.toLocaleLowerCase(getActiveLocale()))?.id || ""; }
function dateLabel(value: string) { const date = new Date(`${value}T12:00:00Z`); return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(getActiveLocale(), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date); }
function validate(draft: Draft): Errors {
  const errors: Errors = {};
  if (!draft.sourceName.trim()) errors.sourceName = translate("mobile:readingEntry.errors.bookRequired");
  if (!/^\d+$/.test(draft.pages) || !Number.isSafeInteger(Number(draft.pages)) || Number(draft.pages) < 1) errors.pages = translate("mobile:readingEntry.errors.pagesInvalid");
  if (!/^\d+$/.test(draft.minutes) || !Number.isSafeInteger(Number(draft.minutes)) || Number(draft.minutes) < 1) errors.minutes = translate("mobile:readingEntry.errors.minutesInvalid");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(draft.date) ? new Date(`${draft.date}T12:00:00Z`) : new Date(NaN);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== draft.date || draft.date > today()) errors.date = translate("mobile:readingEntry.errors.dateInvalid");
  return errors;
}
function invalidate(queryClient: ReturnType<typeof useQueryClient>) { for (const key of ["mobile-readings", "mobile-reading-stats", "mobile-ranking", "mobile-heatmap"]) void queryClient.invalidateQueries({ queryKey: [key] }); }

function stepValue(value: string, delta: number, min: number) {
  const current = /^\d+$/.test(value) ? Number(value) : 0;
  return String(Math.max(min, current + delta));
}

function StepButtons({ value, step, min, onChange, label }: { value: string; step: number; min: number; onChange: (value: string) => void; label: string }) {
  const { t } = useTranslation();
  return <div className="mt-2 grid grid-cols-2 gap-2">
    <button type="button" className="mobile-choice flex items-center justify-center" aria-label={t("mobile:m3.entry.decrease", { field: label, step })} onClick={() => onChange(stepValue(value, -step, min))}><Minus size={16} /></button>
    <button type="button" className="mobile-choice flex items-center justify-center" aria-label={t("mobile:m3.entry.increase", { field: label, step })} onClick={() => onChange(stepValue(value, step, min))}><Plus size={16} /></button>
  </div>;
}

function ReadingForm({ draft, onChange, books, readings, categories, pending, error, onSubmit, editing = false }: {
  draft: Draft; onChange: (field: Field, value: string) => void; books: MobileBook[]; readings: ReadingEntry[]; categories: Category[]; pending: boolean; error: string | null; onSubmit: () => void; editing?: boolean;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { t } = useTranslation();
  const [showCalendar, setShowCalendar] = useState(draft.date !== today() && draft.date !== yesterday());
  const [errors, setErrors] = useState<Errors>({});
  const candidates = useMemo(() => {
    const result: Array<{ title: string; localBook?: MobileBook; reading?: ReadingEntry }> = [];
    const byTitle = new Map<string, typeof result[number]>();
    for (const reading of [...readings].sort((a, b) => b.reading_date.localeCompare(a.reading_date))) { const key = reading.source_name.trim().toLocaleLowerCase(getActiveLocale()); if (key && !byTitle.has(key)) { const item = { title: reading.source_name, reading }; byTitle.set(key, item); result.push(item); } }
    for (const book of [...books].sort((a, b) => String(b.lastOpenedAt || "").localeCompare(String(a.lastOpenedAt || "")))) { const key = book.title.trim().toLocaleLowerCase(getActiveLocale()); if (!key) continue; const existing = byTitle.get(key); if (existing) existing.localBook = book; else { const item = { title: book.title, localBook: book }; byTitle.set(key, item); result.push(item); } }
    return result;
  }, [books, readings]);
  const matches = candidates.filter((item) => item.title.toLocaleLowerCase(getActiveLocale()).includes(search.toLocaleLowerCase(getActiveLocale()))).slice(0, search ? 12 : 6);
  const change = (field: Field, value: string) => { onChange(field, value); if (field in errors) setErrors((current) => ({ ...current, [field]: undefined })); };
  // "From page X to page Y" fills the page count; the user still decides the number.
  const onRange = (from: string, to: string) => {
    onChange("fromPage", from); onChange("toPage", to);
    if (from && to && Number(to) > Number(from)) change("pages", String(Number(to) - Number(from)));
  };
  const choose = (item: typeof candidates[number]) => {
    change("sourceName", item.title); onChange("localBookId", item.localBook?.id || ""); onChange("remoteBookId", item.reading?.book_id || "");
    const id = item.localBook ? categoryForBook(item.localBook, categories) || item.reading?.category_id || "" : item.reading?.category_id || "";
    change("categoryId", categories.some((category) => category.id === id) ? id : ""); onChange("fromPage", suggestedStartPage(bookKey(item.title)) ?? ""); onChange("toPage", ""); setPickerOpen(false); setSearch("");
  };
  const formRef = useRef<HTMLFormElement>(null);
  const chooseManual = () => { change("sourceName", search.trim()); onChange("localBookId", ""); onChange("remoteBookId", ""); change("categoryId", ""); setPickerOpen(false); };
  const submitButton = <button className="mobile-primary-button" disabled={pending} type="submit">{pending ? <Loader2 size={18} className="animate-spin" /> : editing ? <Check size={18} /> : <Plus size={18} />}{pending ? t("mobile:readingEntry.saving") : editing ? t("mobile:readingEntry.saveChanges") : t("mobile:readingEntry.saveReading")}</button>;
  // Quick entry: pages, minutes, save. Everything else is folded away.
  const secondary = (children: ReactNode) => editing ? children : <details className="group rounded-2xl border border-border bg-surface-muted/40 p-3 [&_summary::-webkit-details-marker]:hidden">
    <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between text-sm font-semibold text-foreground-muted">{t("mobile:m3.entry.moreDetails")}<ChevronDown size={16} className="transition-transform group-open:rotate-180" /></summary>
    <div className="mt-3 space-y-5">{children}</div>
  </details>;
  return <form ref={formRef} className="space-y-5" noValidate onSubmit={(event) => { event.preventDefault(); const next = validate(draft); setErrors(next); if (Object.keys(next).length === 0) onSubmit(); }}>
    <div><label className="mb-2 block text-sm font-semibold text-foreground" htmlFor={editing ? "reading-book" : "reading-book-trigger"}>{t("mobile:readingEntry.bookLabel")}</label>
      {editing ? <input id="reading-book" className="mobile-field" value={draft.sourceName} onChange={(event) => change("sourceName", event.target.value)} /> : <>
        <button id="reading-book-trigger" className="mobile-field mobile-book-trigger text-left" onClick={() => setPickerOpen((value) => !value)} type="button" aria-label={
            draft.sourceName
              ? t("mobile:readingEntry.bookSelectedAriaLabel", { name: draft.sourceName })
              : t("mobile:readingEntry.chooseBookPlaceholder")
          } aria-expanded={pickerOpen} aria-controls="reading-book-picker"><BookOpen size={19} className="shrink-0 text-primary" /><span className={`min-w-0 flex-1 truncate ${draft.sourceName ? "text-foreground" : "text-foreground-subtle"}`}>{draft.sourceName || t("mobile:readingEntry.chooseBookPlaceholder")}</span><ChevronDown size={18} className="shrink-0 text-foreground-subtle" /></button>
        {pickerOpen && <div id="reading-book-picker" className="mt-2 rounded-2xl border border-border-strong bg-surface p-3"><MobileInput aria-label={t("mobile:readingEntry.bookSearchAriaLabel")} icon={Search} value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (matches[0]) choose(matches[0]); else if (search.trim()) chooseManual(); } }} placeholder={t("mobile:readingEntry.bookSearchPlaceholder")} autoFocus /><p className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-foreground-subtle">{search ? t("mobile:readingEntry.searchResultsLabel") : t("mobile:readingEntry.recentBooksLabel")}</p><div className="max-h-56 overflow-y-auto">{matches.map((item) => <button key={item.localBook?.id || item.reading?.book_id || item.title} className="flex min-h-12 w-full items-center gap-3 border-b border-border px-2 text-left text-sm last:border-0" onClick={() => choose(item)} type="button"><BookOpen size={17} className="shrink-0 text-foreground-subtle" /><span className="min-w-0 flex-1 truncate">{item.title}</span></button>)}{matches.length === 0 && <p className="px-2 py-3 text-sm text-foreground-subtle">{t("mobile:readingEntry.noBooksFoundList")}</p>}</div><button className="mt-2 min-h-11 w-full rounded-xl bg-surface-muted px-3 text-left text-sm font-semibold text-primary" onClick={chooseManual} disabled={!search.trim()} type="button">{t("mobile:readingEntry.useTypedTitle", { title: search.trim() || t("mobile:readingEntry.otherBookTitle") })}</button></div>}
      </>}{errors.sourceName && <p className="mobile-field-error">{errors.sourceName}</p>}
    </div>
    <div className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2">
      <MobileFieldFrame label={t("mobile:readingEntry.pagesReadLabel")} htmlFor="reading-pages" error={errors.pages}>
        <div className="relative"><MobileInput id="reading-pages" icon={BookOpen} className="pr-16" type="text" inputMode="numeric" pattern="[0-9]*" enterKeyHint="next" value={draft.pages} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); formRef.current?.querySelector<HTMLInputElement>("#reading-minutes")?.focus(); } }} onChange={(event) => change("pages", event.target.value)} placeholder={t("mobile:readingEntry.pagesPlaceholder")} /><span className="pointer-events-none absolute right-4 top-3.5 text-sm text-foreground-subtle">{t("mobile:readingEntry.pagesUnit")}</span></div>
        <StepButtons value={draft.pages} step={1} min={1} onChange={(value) => change("pages", value)} label={t("mobile:readingEntry.pagesReadLabel")} />
      </MobileFieldFrame>
      <MobileFieldFrame label={t("mobile:readingEntry.readingTimeLabel")} htmlFor="reading-minutes" error={errors.minutes}>
        <div className="relative"><MobileInput id="reading-minutes" icon={Clock3} className="pr-16" type="text" inputMode="numeric" pattern="[0-9]*" enterKeyHint={editing ? "done" : "send"} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); (event.target as HTMLInputElement).blur(); formRef.current?.requestSubmit(); } }} value={draft.minutes} onChange={(event) => change("minutes", event.target.value)} placeholder={t("mobile:readingEntry.minutesPlaceholder")} /><span className="pointer-events-none absolute right-4 top-3.5 text-sm text-foreground-subtle">{t("mobile:readingEntry.minutesUnit")}</span></div>
        <StepButtons value={draft.minutes} step={5} min={1} onChange={(value) => change("minutes", value)} label={t("mobile:readingEntry.readingTimeLabel")} />
      </MobileFieldFrame>
    </div>
    {error && <p className="rounded-xl border border-destructive/30 bg-destructive-muted p-3 text-sm text-destructive" role="alert">{error}</p>}
    {!editing && submitButton}
    {secondary(<>
    {!editing && <div>
      <p className="text-xs text-foreground-muted">{t("mobile:m3.entry.rangeHint")}</p>
      <div className="mt-2 flex items-center gap-2 text-sm">
        <span className="text-foreground-muted">{t("mobile:m3.entry.fromPage")}</span>
        <input aria-label={t("mobile:m3.entry.fromPage")} className="mobile-field !h-11 w-20 text-center" inputMode="numeric" value={draft.fromPage} onChange={(event) => onRange(event.target.value.replace(/\D/g, ""), draft.toPage)} />
        <span className="text-foreground-muted">{t("mobile:m3.entry.toPage")}</span>
        <input aria-label={t("mobile:m3.entry.toPage")} className="mobile-field !h-11 w-20 text-center" inputMode="numeric" value={draft.toPage} onChange={(event) => onRange(draft.fromPage, event.target.value.replace(/\D/g, ""))} />
      </div>
    </div>}
    <div><span className="mb-2 block text-sm font-semibold text-foreground">{t("mobile:readingEntry.whenDidYouRead")}</span><div className="grid grid-cols-3 gap-2">{[{ label: t("mobile:readingEntry.today"), value: today() }, { label: t("mobile:readingEntry.yesterday"), value: yesterday() }].map((item) => <button key={item.label} className={`mobile-choice ${draft.date === item.value ? "mobile-choice-active" : ""}`} onClick={() => { change("date", item.value); setShowCalendar(false); }} type="button" aria-pressed={draft.date === item.value}>{item.label}</button>)}<button className={`mobile-choice ${draft.date !== today() && draft.date !== yesterday() ? "mobile-choice-active" : ""}`} onClick={() => setShowCalendar(true)} type="button">{t("mobile:readingEntry.otherDate")}</button></div>{showCalendar && <input aria-label={t("mobile:readingEntry.readingDateAriaLabel")} className="mobile-field mt-2" type="date" max={today()} value={draft.date} onChange={(event) => change("date", event.target.value)} />}{errors.date && <p className="mobile-field-error">{errors.date}</p>}</div>
    <MobileFieldFrame label={t("mobile:readingEntry.categoryLabel")} htmlFor="reading-category" error={errors.categoryId} hint={t("mobile:readingEntry.categoryHint")}>
      <MobileSelect id="reading-category" icon={Tags} value={draft.categoryId} onChange={(event) => change("categoryId", event.target.value)}><option value="">{t("mobile:readingEntry.chooseCategory")}</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</MobileSelect>
    </MobileFieldFrame>
    </>)}
    {editing && submitButton}
  </form>;
}

export default function MobileReadingEntryScreen({ books, sessionEmail, selectedBook, onOpenProfile }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const enabled = isAccountQueryEnabled(sessionEmail);
  const [view, setView] = useState<"register" | "history">("register");
  const [draft, setDraft] = useState(() => restoredDraft(sessionEmail, selectedBook, books));
  const [editDraft, setEditDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<ReadingEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  const { data: categories = [], isLoading: categoriesLoading, error: categoriesError, refetch: refetchCategories } = useQuery({ queryKey: ["mobile-categories"], queryFn: getCategories, enabled });
  const { data: readings = [], isLoading: readingsLoading, error: readingsError, refetch: refetchReadings } = useQuery({ queryKey: ["mobile-readings"], queryFn: getUserReadings, enabled });
  useEffect(() => { if (selectedBook && draft.localBookId === selectedBook.id && !draft.categoryId && categories.length) { const id = categoryForBook(selectedBook, categories); if (id) setDraft((current) => ({ ...current, categoryId: id })); } }, [selectedBook, draft.localBookId, draft.categoryId, categories]);
  useEffect(() => { if (sessionEmail) localStorage.setItem(draftKey(sessionEmail), JSON.stringify(draft)); }, [draft, sessionEmail]);
  const sorted = useMemo(() => [...readings].sort((a, b) => b.reading_date.localeCompare(a.reading_date) || String(b.created_at || "").localeCompare(String(a.created_at || ""))), [readings]);
  const grouped = new Map<string, ReadingEntry[]>();
  for (const reading of sorted.filter((item) => item.source_name.toLocaleLowerCase(getActiveLocale()).includes(historySearch.toLocaleLowerCase(getActiveLocale())))) grouped.set(reading.reading_date, [...(grouped.get(reading.reading_date) || []), reading]);
  const change = (field: Field, value: string) => { setDraft((current) => ({ ...current, [field]: value })); setError(null); };
  const changeEdit = (field: Field, value: string) => { setEditDraft((current) => current && ({ ...current, [field]: value })); setError(null); };
  const submit = useMutation({
    mutationFn: async (input: Draft) => {
      const localBook = books.find((book) => book.id === input.localBookId) || null;
      const categoryId = input.categoryId || (localBook ? categoryForBook(localBook, categories) : "") || pickCategoryId(categories) || "";
      const title = input.sourceName.trim();
      const queue = async () => {
        const category = categories.find((item) => item.id === categoryId)?.name ?? localBook?.category;
        await queueReadingEntry({ bookId: localBook?.id, title, pages: Number(input.pages), minutes: Number(input.minutes), date: input.date, category });
        return { input, categoryId, queued: true };
      };
      // Offline (or the server unreachable): the entry waits on the phone and is sent later.
      if (navigator.onLine === false || !categoryId) return queue();
      try {
        const bookId = input.remoteBookId || await getOrCreateBookRecord({ title, author: localBook?.author, thumbnailUrl: localBook?.thumbnailUrl, totalPages: localBook?.totalPages, isbn: localBook?.isbn, categoryId });
        await createReadingEntry(title, Number(input.pages), input.date, Number(input.minutes), categoryId, bookId);
        return { input, categoryId, queued: false };
      } catch (cause) {
        if (isNetworkFailure(cause)) return queue();
        throw cause;
      }
    },
    onSuccess: ({ input, categoryId, queued: wasQueued }) => {
      rememberEntry(bookKey(input.sourceName), { categoryId, endPage: input.toPage ? Number(input.toPage) : undefined });
      invalidate(queryClient);
      (document.activeElement as HTMLElement | null)?.blur?.();
      toast.success(`${t("mobile:m3.entry.savedToast", { pages: input.pages, minutes: formatReadingMinutes(Number(input.minutes)) })}${wasQueued ? `\n${t("mobile:m3.entry.queued")}` : ""}`, { id: "reading-saved" });
      setDraft((current) => ({ ...current, pages: "", minutes: "", date: today(), fromPage: input.toPage || current.fromPage, toPage: "" }));
      setError(null);
    },
    onError: (cause: Error) => setError(cause.message),
  });
  const update = useMutation({ mutationFn: async (input: Draft) => { if (!editing) return; if (navigator.onLine === false) throw new Error(translate("mobile:readingEntry.offlineUpdateError")); await updateReadingEntry(editing.id, input.sourceName.trim(), Number(input.pages), input.date, Number(input.minutes), input.categoryId); }, onSuccess: () => { invalidate(queryClient); setEditing(null); setEditDraft(null); setError(null); }, onError: (cause: Error) => setError(cause.message) });
  // Deleting is instant: the entry leaves the list at once and is removed on
  // the server a few seconds later, unless the user taps Undo.
  const pendingDeletes = useRef(new Map<string, number>());
  useEffect(() => () => { for (const [id, timer] of pendingDeletes.current) { window.clearTimeout(timer); void deleteReadingEntry(id).catch(() => undefined); } }, []);
  const removeReading = (reading: ReadingEntry) => {
    queryClient.setQueryData<ReadingEntry[]>(["mobile-readings"], (current = []) => current.filter((item) => item.id !== reading.id));
    const timer = window.setTimeout(() => {
      pendingDeletes.current.delete(reading.id);
      deleteReadingEntry(reading.id).then(() => invalidate(queryClient)).catch((cause: Error) => { setError(cause.message); invalidate(queryClient); });
    }, 5000);
    pendingDeletes.current.set(reading.id, timer);
    toast((item) => <span className="flex items-center gap-3"><span className="min-w-0 flex-1">{t("mobile:m3.entry.deleted", { name: reading.source_name })}</span><button type="button" className="shrink-0 font-semibold text-primary" onClick={() => {
      window.clearTimeout(pendingDeletes.current.get(reading.id));
      pendingDeletes.current.delete(reading.id);
      invalidate(queryClient);
      toast.dismiss(item.id);
    }}>{t("mobile:m3.actions.undo")}</button></span>, { duration: 5000 });
  };
  if (!enabled) return <MobileAccountGate title={t("mobile:readingEntry.gateTitle")} body={t("mobile:readingEntry.gateBody")} onOpenProfile={onOpenProfile} />;
  return <section className="space-y-4 px-4 py-5">
    <MobileQueryError error={categoriesError || readingsError} onRetry={() => { void Promise.all([refetchCategories(), refetchReadings()]); }} />
    <div className="rounded-3xl border border-border/[0.07] bg-gradient-to-br from-surface to-background p-5"><p className="text-xs font-semibold uppercase tracking-widest text-primary">{t("mobile:readingEntry.diaryKicker")}</p><h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">{view === "register" ? t("mobile:readingEntry.registerReadingTitle") : t("mobile:readingEntry.historyTitle")}</h2><p className="mt-1 text-sm leading-6 text-foreground-muted">{view === "register" ? t("mobile:readingEntry.registerSubtitle") : t("mobile:readingEntry.historySubtitle")}</p><div className="mt-5 grid grid-cols-2 rounded-2xl bg-background p-1" role="tablist" aria-label={t("mobile:readingEntry.tabsAriaLabel")}><button className={`min-h-11 rounded-xl text-sm font-semibold ${view === "register" ? "bg-surface-muted text-foreground" : "text-foreground-subtle"}`} onClick={() => setView("register")} role="tab" aria-selected={view === "register"} type="button">{t("mobile:readingEntry.registerTab")}</button><button className={`min-h-11 rounded-xl text-sm font-semibold ${view === "history" ? "bg-surface-muted text-foreground" : "text-foreground-subtle"}`} onClick={() => setView("history")} role="tab" aria-selected={view === "history"} type="button">{t("mobile:readingEntry.historyTab")}</button></div></div>
    {view === "register" ? <div className="rounded-3xl border border-border/[0.07] bg-surface p-5">{categoriesLoading && <p className="mb-4 flex items-center gap-2 text-sm text-foreground-muted"><Loader2 className="animate-spin" size={16} />{t("mobile:readingEntry.loadingCategories")}</p>}<ReadingForm draft={draft} onChange={change} books={books} readings={readings} categories={categories} pending={submit.isPending} error={error} onSubmit={() => submit.mutate(draft)} />{!categoriesLoading && categories.length === 0 && <p className="mt-3 text-sm text-warning">{t("mobile:readingEntry.noCategoriesWarning")}</p>}</div> : <div className="space-y-4"><MobileInput icon={Search} aria-label={t("mobile:readingEntry.searchHistoryAriaLabel")} value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} placeholder={t("mobile:readingEntry.searchHistoryPlaceholder")} />{error && <p className="rounded-xl border border-destructive/30 bg-destructive-muted p-3 text-sm text-destructive" role="alert">{error}</p>}{readingsLoading && <p className="flex items-center gap-2 text-sm text-foreground-muted"><Loader2 size={17} className="animate-spin" />{t("mobile:readingEntry.loadingHistory")}</p>}{!readingsLoading && grouped.size === 0 && <div className="rounded-3xl border border-border/[0.07] bg-surface p-8 text-center"><CalendarDays className="mx-auto text-foreground-subtle" size={28} /><p className="mt-3 text-sm font-semibold">{historySearch ? t("mobile:readingEntry.noBooksFoundTitle") : t("mobile:readingEntry.historyEmptyTitle")}</p><p className="mt-1 text-sm text-foreground-subtle">{historySearch ? t("mobile:readingEntry.noBooksFoundHint") : t("mobile:readingEntry.historyEmptyHint")}</p></div>}{[...grouped.entries()].map(([date, entries]) => <div key={date}><h3 className="mb-2 px-1 text-sm font-semibold capitalize text-foreground-muted">{dateLabel(date)}</h3><div className="divide-y divide-border overflow-hidden rounded-2xl border border-border/[0.07] bg-surface">{entries.map((reading) => <article key={reading.id} className="p-4"><div className="flex items-start gap-3"><div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary-muted text-primary"><BookOpen size={19} /></div><div className="min-w-0 flex-1"><p className="font-semibold text-foreground">{reading.source_name}</p><p className="mt-1 flex items-center gap-2 text-sm text-foreground-muted"><span>{reading.pages} páginas</span><span aria-hidden="true">·</span><Clock3 size={14} />{formatReadingMinutes(Number(reading.reading_time || 0))}</p></div></div><div className="mt-3 flex justify-end gap-2"><button className="min-h-11 rounded-xl bg-surface-muted px-4 text-sm font-semibold text-foreground" onClick={() => { setEditing(reading); setEditDraft({ sourceName: reading.source_name, localBookId: "", remoteBookId: reading.book_id || "", pages: String(reading.pages), minutes: String(reading.reading_time), date: reading.reading_date, categoryId: reading.category_id || "", fromPage: "", toPage: "" }); setError(null); }} type="button"><Edit3 size={15} className="mr-2 inline" />{t("mobile:readingEntry.editButton")}</button><button className="min-h-11 rounded-xl bg-destructive px-4 text-sm font-semibold text-destructive-foreground" onClick={() => removeReading(reading)} type="button"><Trash2 size={15} className="mr-2 inline" />{t("mobile:readingEntry.deleteButton")}</button></div></article>)}</div></div>)}</div>}
    {editing && editDraft && <div className="fixed inset-0 z-[90] flex items-end bg-backdrop" role="presentation"><div className="max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl border border-border-strong bg-background p-5 pb-[max(24px,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" aria-label={t("mobile:readingEntry.editDialogAriaLabel")}><div className="mb-5 flex items-center justify-between"><div><p className="text-xs font-semibold uppercase tracking-wide text-primary">{t("mobile:readingEntry.fixEntryKicker")}</p><h2 className="mt-1 text-xl font-semibold">{t("mobile:readingEntry.editReadingTitle")}</h2></div><button className="grid h-11 w-11 place-items-center rounded-full bg-surface" onClick={() => { setEditing(null); setEditDraft(null); }} aria-label={t("mobile:readingEntry.closeEditAriaLabel")} type="button"><X size={19} /></button></div><ReadingForm draft={editDraft} onChange={changeEdit} books={books} readings={readings} categories={categories} pending={update.isPending} error={error} onSubmit={() => update.mutate(editDraft)} editing /></div></div>}
  </section>;
}
