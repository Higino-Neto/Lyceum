import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { ArrowDownNarrowWide, ArrowUpNarrowWide, Check, Copy, Download, Eye, EyeOff, Loader2, Tablet, Undo2 } from "lucide-react";
import { Segments } from "../../../components/ui/Segments";
import WelcomePanel, { WelcomeAction } from "../../../components/ui/WelcomePanel";
import type { WordBrief } from "../../../core/dictionary-packs/brief";
import { asTable, byLastLookup, byMonth, plainLetters, type VocabularyWord, type WordLookup, type WordOrder } from "../../../features/kindle/vocabulary";
import { useBriefs } from "../../../features/kindle/useBriefs";
import type { useKindleMarks } from "../../../features/kindle/useKindleMarks";
import { toastWithUndo } from "../../../features/notes/ui/undoToast";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTranslation } from "../../../i18n";
import { Row, WallColumn } from "../wall/BookColumn";
import { Found } from "../wall/StickyNote";
import { useColumns, type WallSize } from "../wall/useColumns";
import { useWallMotion } from "../wall/useWallMotion";
import { OpenWord } from "./OpenWord";
import { WORD_SIZES } from "./wordSizes";
import "../wall/wall.css";
import "./words.css";

type View = "learning" | "mastered";
const ICON_BUTTON = "grid h-10 w-10 shrink-0 place-items-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground aria-pressed:bg-surface-muted aria-pressed:text-foreground";
/** Looked up this often, a word has not been learned by itself. */
const OFTEN = 3;

/** The words looked up on the Kindle, by language: to learn and mastered, by when they were looked up. */
export function WordsWall({ kindle, titleOf, tabs }: { kindle: ReturnType<typeof useKindleMarks>; titleOf: (lookup: WordLookup) => string; tabs: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { vocabulary, setMastered, setTranslation } = kindle;
  const target = i18n.language.split("-")[0]!;
  const [chosen, setLanguage] = useLocalStorage<string | null>("words_language", null);
  const [order, setOrder] = useLocalStorage<WordOrder>("words_order", "newest");
  const [hidden, setHidden] = useLocalStorage<boolean>("words_hidden", false);
  const [view, setView] = useState<View>("learning");
  const [typed, setTyped] = useState("");
  const query = useDeferredValue(typed.trim());
  const [openId, setOpenId] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const pressedOutside = useRef(false);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { element: wall, ref: wallRef, size } = useColumns(WORD_SIZES);
  const capture = useWallMotion(wall, scroller, openId, null);

  const names = useMemo(() => new Intl.DisplayNames([i18n.language], { type: "language", fallback: "code" }), [i18n.language]);
  const nameOf = useCallback((language: string) => {
    if (language === "und") return t("notes:words.unknownLanguage");
    const name = names.of(language) ?? language;
    return name.charAt(0).toLocaleUpperCase(i18n.language) + name.slice(1);
  }, [i18n.language, names, t]);

  const languages = useMemo(() => {
    const counts = new Map<string, { learning: number; mastered: number }>();
    for (const { language, mastered } of vocabulary) {
      const count = counts.get(language) ?? { learning: 0, mastered: 0 };
      count[mastered ? "mastered" : "learning"] += 1;
      counts.set(language, count);
    }
    return [...counts].map(([language, count]) => ({ language, ...count })).sort((a, b) => b.learning + b.mastered - a.learning - a.mastered);
  }, [vocabulary]);
  const language = chosen && languages.some((one) => one.language === chosen) ? chosen : null;

  const inLanguage = useMemo(() => byLastLookup(language ? vocabulary.filter((word) => word.language === language) : vocabulary, order), [language, order, vocabulary]);
  const langs = useMemo(() => (language ? [language] : languages.map((one) => one.language)), [language, languages]);
  const { briefOf, missing, progress, install } = useBriefs(inLanguage, langs, target);

  const meaningOf = (word: VocabularyWord) => word.translation ?? briefOf(word)?.meanings.join(", ") ?? "";
  const sought = plainLetters(query);
  const found = sought
    ? inLanguage.filter((word) => [word.label, meaningOf(word), ...word.lookups.map(({ form }) => form)].some((text) => plainLetters(text).includes(sought)))
    : inLanguage;
  const learning = found.filter(({ mastered }) => !mastered);
  const shown = view === "learning" ? learning : found.filter(({ mastered }) => mastered);

  useEffect(() => {
    scroller?.scrollTo({ top: 0 });
    setSmall(false);
    setOpenId(null);
  }, [language, order, query, scroller, view]);

  const close = (focus = true) => {
    const id = openId;
    capture(id);
    setOpenId(null);
    if (id && focus) requestAnimationFrame(() => wall?.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"] .sticky-note`)?.focus({ preventScroll: true }));
  };
  const failed = () => toast.error(t("notes:errors.save"));
  const master = (word: VocabularyWord) => {
    capture(null);
    setOpenId(null);
    void setMastered(word, !word.mastered).catch(failed);
    toastWithUndo(
      t(word.mastered ? "notes:words.learningAgain" : "notes:words.nowMastered", { word: word.label }),
      () => void setMastered(word, word.mastered).catch(failed),
    );
  };
  const copy = async (words: VocabularyWord[]) => {
    try {
      await navigator.clipboard.writeText(asTable(words.map((word) => ({
        label: briefOf(word)?.word ?? word.label, meaning: meaningOf(word), sentence: word.lookups.find(({ sentence }) => sentence)?.sentence ?? "",
      }))));
      toast.success(t("notes:words.copied", { count: words.length }));
    } catch {
      toast.error(t("notes:words.copyFailed"));
    }
  };

  const keys = useRef({ close, openId });
  keys.current = { close, openId };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !keys.current.openId || (event.target as HTMLElement | null)?.closest("nav")) return;
      event.preventDefault();
      keys.current.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || (event.target as HTMLElement | null)?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const monthName = (month: string) => {
    const [year, number] = month.split("-").map(Number) as [number, number];
    if (year < 2000) return t("notes:words.noDate");
    const name = new Date(year, number - 1, 1).toLocaleDateString(i18n.language, { month: "long", year: "numeric" });
    return name.charAt(0).toLocaleUpperCase(i18n.language) + name.slice(1);
  };
  const heading = language ? nameOf(language) : t("notes:words.all");
  const countOf = (one: { learning: number; mastered: number }) => one[view];

  return (
    <div className="notes-wall flex h-full min-h-0 flex-col bg-background min-[901px]:flex-row">
      <WallColumn
        label={t("notes:words.languages")}
        searchRef={searchRef}
        query={typed}
        onQuery={setTyped}
        searchLabel={t("notes:wall.searchWords")}
        selected={language}
        kindle={{ busy: kindle.bringing, bring: () => void kindle.bring() }}
      >
        <Row current={language === null} count={languages.reduce((sum, one) => sum + countOf(one), 0)} onClick={() => setLanguage(null)}>
          <span className="flex-1 font-semibold">{t("notes:words.all")}</span>
        </Row>
        {languages.map((one) => (
          <Row key={one.language} current={language === one.language} count={countOf(one)} onClick={() => setLanguage(one.language)}>
            <span className="flex-1 font-semibold">{nameOf(one.language)}</span>
          </Row>
        ))}
      </WallColumn>

      <main className="relative min-h-0 min-w-0 flex-1">
        <header className={`absolute inset-x-0 top-0 z-20 flex items-center gap-2 border-b bg-background px-4 transition-[height] duration-150 min-[901px]:px-11 ${small ? "h-[60px] border-border" : "h-[104px] border-transparent"}`}>
          <h1 className={`min-w-0 flex-1 truncate font-bold tracking-tight ${small ? "text-[17px]" : "text-2xl leading-tight"}`}>{heading}</h1>
          {tabs}
          {shown.length > 0 && (
            <>
              <button type="button" onClick={() => setOrder(order === "newest" ? "oldest" : "newest")} title={t(`notes:words.${order}`)} aria-label={t(`notes:words.${order}`)} className={ICON_BUTTON}>
                {order === "newest" ? <ArrowDownNarrowWide size={18} /> : <ArrowUpNarrowWide size={18} />}
              </button>
              <button type="button" aria-pressed={hidden} onClick={() => setHidden(!hidden)} title={t(hidden ? "notes:words.showMeanings" : "notes:words.hideMeanings")} aria-label={t("notes:words.hideMeanings")} className={ICON_BUTTON}>
                {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
              <button type="button" onClick={() => void copy(shown)} title={t("notes:words.copyAll", { count: shown.length })} aria-label={t("notes:words.copyAll", { count: shown.length })} className={ICON_BUTTON}><Copy size={17} /></button>
            </>
          )}
        </header>

        <div
          ref={setScroller}
          data-hide-meanings={hidden || undefined}
          onPointerDown={(event) => { pressedOutside.current = !(event.target as HTMLElement).closest("button, [data-open]"); }}
          onClick={(event) => {
            const pressed = event.target as HTMLElement;
            if (openId && pressedOutside.current && pressed.isConnected && !pressed.closest("button, [data-open]")) close();
          }}
          onScroll={(event) => {
            const { scrollTop } = event.currentTarget;
            setSmall((now) => (now ? scrollTop > 4 : scrollTop > 24));
          }}
          className="h-full overflow-y-auto"
        >
          <div className="px-4 pb-[30vh] pt-[112px] min-[901px]:px-11">
            <div ref={wallRef} className="mx-auto max-w-[1244px]">
              {vocabulary.length === 0 ? kindle.ready && (
                <WelcomePanel
                  icon={<Tablet size={28} strokeWidth={1.75} />}
                  title={t("notes:words.welcome")}
                  actions={<WelcomeAction primary icon={kindle.bringing ? <Loader2 size={16} className="animate-spin" /> : <Tablet size={16} />} onClick={() => { if (!kindle.bringing) void kindle.bring(); }}>{t("notes:words.bring")}</WelcomeAction>}
                />
              ) : (
                <>
                  <div className="mb-7 flex flex-wrap items-center gap-2.5">
                    <Segments<View>
                      value={view}
                      onChange={setView}
                      label={t("notes:words.state")}
                      className="h-10 [&>button]:flex-auto [&>button]:px-4 [&>button]:text-sm"
                      items={[
                        { value: "learning", label: <>{t("notes:words.learning")} <span className="ml-1 tabular-nums opacity-65">{learning.length}</span></> },
                        { value: "mastered", label: <>{t("notes:words.mastered")} <span className="ml-1 tabular-nums opacity-65">{found.length - learning.length}</span></> },
                      ]}
                    />
                    {missing.map(({ id, lang, size: bytes }) => {
                      const busy = id in progress;
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={busy}
                          title={t("notes:words.dictionaryHint")}
                          onClick={() => void install(id).then((done) => { if (!done) toast.error(t("notes:words.dictionaryFailed")); }).catch(() => toast.error(t("notes:words.dictionaryFailed")))}
                          className="flex h-10 items-center gap-2 rounded-md border border-dashed border-border-strong px-3 text-sm font-medium text-foreground-muted hover:bg-surface hover:text-foreground disabled:cursor-default"
                        >
                          {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                          {t("notes:words.dictionary", { language: names.of(lang) ?? lang })}
                          <span className="tabular-nums opacity-75">{busy ? `${progress[id]}%` : bytes > 0 ? `${Math.round(bytes / 1e6)} MB` : ""}</span>
                        </button>
                      );
                    })}
                  </div>
                  {shown.length === 0 && (
                    <p className="pt-[12vh] text-center text-foreground-muted">
                      {query ? t("notes:wall.noResults", { query }) : t(view === "learning" ? "notes:words.noneToLearn" : "notes:words.noneMastered")}
                    </p>
                  )}
                  {byMonth(shown).map(({ month, words }) => (
                    <section key={month} aria-label={monthName(month)} className="mb-10">
                      <h2 className="sticky top-[60px] z-10 -mx-2 mb-1 flex items-baseline gap-2.5 bg-background px-2 py-2.5 text-base font-semibold text-foreground">
                        {monthName(month)}
                        <span className="text-sm font-normal tabular-nums text-foreground-subtle">{words.length}</span>
                      </h2>
                      <WordGrid
                        words={words}
                        size={size}
                        query={query}
                        openId={openId}
                        briefOf={briefOf}
                        onOpen={(id) => { capture(id); setOpenId(id); }}
                        onMaster={master}
                        draw={(word, place) => (
                          <OpenWord
                            key={word.id}
                            word={word}
                            brief={briefOf(word)}
                            languageName={nameOf(word.language)}
                            titleOf={titleOf}
                            place={place}
                            onMaster={() => master(word)}
                            onCopy={() => void copy([word])}
                            onTranslate={(text) => void setTranslation(word, text).catch(failed)}
                            onClose={() => close()}
                          />
                        )}
                      />
                    </section>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

interface WordGridProps {
  words: VocabularyWord[];
  size: WallSize;
  query: string;
  openId: string | null;
  briefOf: (word: VocabularyWord) => WordBrief | null;
  onOpen: (id: string) => void;
  onMaster: (word: VocabularyWord) => void;
  draw: (word: VocabularyWord, place: { column: number; row: number; span: number; gap: number }) => ReactNode;
}

function WordGrid({ words, size, query, openId, briefOf, onOpen, onMaster, draw }: WordGridProps) {
  const { columns, gap } = size;
  return (
    <div className="words-grid" style={{ containIntrinsicHeight: `auto ${Math.ceil(words.length / columns) * (132 + gap)}px` }}>
      {words.map((word, index) => {
        if (word.id !== openId) return <WordCard key={word.id} word={word} brief={briefOf(word)} query={query} onOpen={() => onOpen(word.id)} onMaster={() => onMaster(word)} />;
        const span = Math.min(3, columns);
        return draw(word, { span, gap, row: Math.floor(index / columns), column: Math.min(index % columns, columns - span) });
      })}
    </div>
  );
}

function WordCard({ word, brief, query, onOpen, onMaster }: { word: VocabularyWord; brief: WordBrief | null; query: string; onOpen: () => void; onMaster: () => void }) {
  const { t } = useTranslation();
  const label = brief?.word ?? word.label;
  const meaning = word.translation ?? brief?.meanings.join(", ");
  const times = word.lookups.length;
  const said = t(word.mastered ? "notes:words.learnAgain" : "notes:words.master");
  return (
    <div className="word-card" data-note={word.id}>
      <button type="button" onClick={onOpen} data-often={times >= OFTEN || undefined} className="sticky-note" style={times >= OFTEN ? undefined : { background: "var(--paper-none)" }}>
        <span lang={word.language} className={`block max-w-full truncate font-[family-name:var(--book-serif)] font-semibold leading-tight ${label.length > 13 ? "text-[19px]" : "text-[23px]"}`}><Found text={label} query={query} /></span>
        {meaning
          ? <span data-lines="" style={{ "--lines": 2 } as React.CSSProperties} className="word-meaning mt-2 text-[15px] leading-snug opacity-85"><Found text={meaning} query={query} /></span>
          : <span data-lines="" lang={word.language} style={{ "--lines": 2 } as React.CSSProperties} className="mt-2 font-[family-name:var(--book-serif)] text-[14px] italic leading-snug opacity-70">{word.lookups[0]!.sentence}</span>}
        {times > 1 && <span className="absolute bottom-3 left-[18px] text-[13px] font-semibold tabular-nums opacity-80">{times}×</span>}
      </button>
      <button type="button" onClick={onMaster} title={said} aria-label={`${said}: ${label}`} className="word-master">
        {word.mastered ? <Undo2 size={17} /> : <Check size={18} />}
      </button>
    </div>
  );
}
