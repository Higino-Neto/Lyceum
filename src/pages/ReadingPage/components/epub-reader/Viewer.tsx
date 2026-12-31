import {
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  
  LoaderCircle,
  
  Sparkles,
  Languages,
  X,
  Focus,
  
} from "lucide-react";
import toast from "react-hot-toast";
import ViewerCore, { type EpubNoteHighlight, type EpubSelectionPayload } from "./ViewerCore";
import type { NoteSourceInput } from "../../../../core/notes";
import { highlightFill } from "../../../../features/notes/noteColors";
import type { RevealRequest } from "../../../../features/notes/notebookSession";
import { SelectionNoteBar } from "../../../../features/notes/ui/SelectionNoteBar";
import { useReaderNotes, type SelectionDraft } from "../../../../features/notes/ui/useReaderNotes";
import ReaderToolbar from "./ReaderToolbar";
import VocabularyPanel from "./VocabularyPanel";
import TableOfContents from "./TableOfContents";
import { useReaderSettings } from "./useReaderSettings";
import type { NavItem } from "./types";
import { DictionaryLookupResult } from "./languages";
import { lookupWithTranslation, translateText } from "./languageServices";
import { GoogleTranslatePanel } from "../../../../features/language-learning/ui/GoogleTranslatePanel";
import { googleTranslateEnabled } from "../../../../features/language-learning/useGoogleTranslation";
import {
  LearningOverlayAnchor,
  
  WordInteractionPayload,
  
} from "./languageLearning";
import useBookVocabulary from "./useBookVocabulary";
import { formatNumber, useTranslation } from "../../../../i18n";

interface ViewerProps {
  /** The whole file, when the launch carried it; otherwise the book is streamed. */
  epubData?: ArrayBuffer;
  fileHash: string;
  fileName?: string;
  filePath?: string;
  /** Reader focus mode from the workspace: hide the toolbar and panels. */
  chromeless?: boolean;
  /** Opens the book in the Lyceum Reader; absent when it cannot. */
  onPages?: () => void;
}

/** Label of the table-of-contents entry for a section href. */
function tocLabelForHref(items: NavItem[], href: string | undefined): string | null {
  if (!href) return null;
  const target = href.split("#")[0];
  for (const item of items) {
    const itemHref = item.href.split("#")[0];
    if (itemHref && (target.endsWith(itemHref) || itemHref.endsWith(target))) return item.label.trim() || null;
    const nested = item.subitems ? tocLabelForHref(item.subitems, href) : null;
    if (nested) return nested;
  }
  return null;
}

interface ActiveWordLookup {
  anchor: LearningOverlayAnchor;
  displayWord: string;
  normalizedWord: string;
  originScrollTop: number;
  isLoading: boolean;
  error: string | null;
  dictionary: DictionaryLookupResult | null;
  translatedDictionary: DictionaryLookupResult | null;
  translation: string | null;
  wordCount?: number;
}

interface ActiveSelectionLookup {
  anchor: LearningOverlayAnchor;
  selectedText: string;
  originScrollTop: number;
  activeAction: "translate" | "simplify" | null;
  isLoading: boolean;
  error: string | null;
  translation: string | null;
  simplifiedText: string | null;
}

type VocabularyFilter = "all" | "learning" | "known";

function escapeCsvValue(value: string) {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

function buildCsv(entries: Array<{
  displayWord: string;
  normalizedWord: string;
  status: string;
  saved: boolean;
  updatedAt: number;
}>) {
  const header = ["word", "normalized_word", "status", "saved", "updated_at"];
  const rows = entries.map((entry) => [
    entry.displayWord,
    entry.normalizedWord,
    entry.status,
    String(entry.saved),
    new Date(entry.updatedAt).toISOString(),
  ]);

  return [header, ...rows]
    .map((row) => row.map((value) => escapeCsvValue(value)).join(","))
    .join("\r\n");
}

function sanitizeExportFileName(fileName?: string) {
  const baseName = (fileName || "book")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9-_]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return `${baseName || "book"}-vocabulary.csv`;
}

interface TranslationEntry {
  key: string;
  text: string;
  label?: string;
  detail?: string;
}

function normalizeResultText(value?: string | null) {
  return (value || "").trim().replace(/\s+/g, " ");
}

function getResultKey(value?: string | null) {
  return normalizeResultText(value).toLocaleLowerCase();
}

function collectTranslationEntries({
  dictionary,
  translatedDictionary,
  skipText,
}: {
  dictionary?: DictionaryLookupResult | null;
  translatedDictionary?: DictionaryLookupResult | null;
  skipText?: string | null;
}) {
  const skippedKeys = new Set(
    normalizeResultText(skipText)
      .split(/[,;]+/)
      .map((part) => getResultKey(part))
      .filter(Boolean),
  );
  const skippedKey = getResultKey(skipText);
  if (skippedKey) {
    skippedKeys.add(skippedKey);
  }
  const seen = new Set<string>();
  const entries: TranslationEntry[] = [];

  translatedDictionary?.meanings?.forEach((meaning, meaningIndex) => {
    const label = meaning.partOfSpeech !== "dictionary" ? meaning.partOfSpeech : undefined;

    meaning.definitions.forEach((definition, definitionIndex) => {
      const text = normalizeResultText(definition.definition);
      const key = getResultKey(text);
      if (!text || skippedKeys.has(key) || seen.has(key)) {
        return;
      }

      const sourceDefinition = dictionary?.meanings?.[meaningIndex]?.definitions?.[definitionIndex];
      entries.push({
        key: `${meaningIndex}-${definitionIndex}-${key}`,
        text,
        label,
        detail: normalizeResultText(sourceDefinition?.example),
      });
      seen.add(key);
    });
  });

  return entries;
}

function ResultBlock({
  label,
  text,
  icon,
}: {
  label: string;
  text: string;
  icon: ReactNode;
}) {
  return (
    <section className="rounded-md border border-border bg-background/80 px-3 py-3">
      <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-foreground-subtle">
        {icon}
        <span>{label}</span>
      </div>
      <p className="text-sm leading-6 text-foreground">{text}</p>
    </section>
  );
}

function TranslationEntryList({ entries }: { entries: TranslationEntry[] }) {
  const { t } = useTranslation();

  if (!entries.length) return null;

  return (
    <section className="rounded-md border border-border bg-background/60 px-3 py-3">
      <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-foreground-subtle">
        <Languages size={14} />
        <span>{t("epub:viewer.meanings")}</span>
      </div>

      <ul className="space-y-2">
        {entries.map((entry) => (
          <li key={entry.key} className="rounded-sm bg-surface/70 px-3 py-2">
            <div className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-foreground-subtle" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <p className="text-sm leading-6 text-foreground">{entry.text}</p>
                  {entry.label && (
                    <span className="text-[11px] uppercase tracking-[0.12em] text-foreground-subtle">
                      {entry.label}
                    </span>
                  )}
                </div>
                {entry.detail && (
                  <p className="mt-1 text-xs italic leading-5 text-foreground-subtle">"{entry.detail}"</p>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TranslationDock({
  title,
  subtitle,
  isLoading,
  translation,
  simplifiedText,
  translatedDictionary,
  dictionary,
  error,
  targetLanguage,
  googleText,
  sourceLanguage,
  onClose,
}: {
  /** Text sent to Google Translate (the word or the excerpt). */
  googleText?: string | null;
  sourceLanguage?: string;
  title: string;
  subtitle?: ReactNode;
  isLoading: boolean;
  translation?: string | null;
  simplifiedText?: string | null;
  translatedDictionary?: DictionaryLookupResult | null;
  dictionary?: DictionaryLookupResult | null;
  error?: string | null;
  targetLanguage: string;
  onClose: () => void;
}) {
  const normalizedTranslation = normalizeResultText(translation);
  const normalizedSimplifiedText = normalizeResultText(simplifiedText);
  const { t } = useTranslation();
  const translatedEntries = collectTranslationEntries({
    dictionary,
    translatedDictionary,
    skipText: normalizedTranslation,
  });
  const hasVisibleResult =
    Boolean(normalizedTranslation) ||
    Boolean(normalizedSimplifiedText) ||
    translatedEntries.length > 0;

  return (
    <LearningDock title={title} subtitle={subtitle} onClose={onClose}>
      {isLoading ? (
        <div className="flex items-center gap-2 rounded-md border border-border bg-background/60 px-3 py-3 text-sm text-foreground-muted">
          <LoaderCircle size={16} className="animate-spin" />
          {t("epub:viewer.processing")}
        </div>
      ) : (
        <div className="space-y-3">
          {normalizedTranslation && (
            <ResultBlock
              label={t("epub:viewer.translationLabel", {
                language: targetLanguage.toUpperCase(),
              })}
              text={normalizedTranslation}
              icon={<Languages size={14} />}
            />
          )}
          {normalizedSimplifiedText && (
            <ResultBlock
              label={t("epub:viewer.simplifiedVersion")}
              text={normalizedSimplifiedText}
              icon={<Sparkles size={14} />}
            />
          )}
          <TranslationEntryList entries={translatedEntries} />
          {!hasVisibleResult && !error && (
            <div className="rounded-md border border-border bg-background/60 px-3 py-3 text-sm text-foreground-muted">
              {t("epub:viewer.noResult")}
            </div>
          )}
          {error && (
            <div className="rounded-md border border-destructive/20 bg-destructive-muted px-3 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </div>
      )}
      {googleText && googleTranslateEnabled() && (
        <div className="mt-3 border-t border-border pt-3">
          <GoogleTranslatePanel text={googleText} sourceLanguage={sourceLanguage ?? "auto"} targetLanguage={targetLanguage} compact />
        </div>
      )}
    </LearningDock>
  );
}

function LearningDock({
  title,
  subtitle,
  children,
  onClose,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <aside className="pointer-events-auto absolute inset-x-3 bottom-3 z-30 flex max-h-[70vh] min-h-[200px] flex-col overflow-hidden rounded-md border border-border bg-overlay shadow-2xl lg:inset-x-auto lg:right-4 lg:top-4 lg:bottom-4 lg:h-auto lg:min-h-0 lg:w-[390px]">
      <div className="flex items-start justify-between gap-3 border-b border-border bg-background/40 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-foreground">{title}</p>
          {subtitle ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-foreground-subtle">
              {subtitle}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="rounded-sm p-2 text-foreground-muted transition hover:bg-surface-muted hover:text-foreground"
          onClick={onClose}
          title={t("epub:viewer.close")}
        >
          <X size={16} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {children}
      </div>
    </aside>
  );
}

export default function Viewer({ epubData, fileHash, fileName, filePath, chromeless = false, onPages }: ViewerProps) {
  const { t, i18n } = useTranslation();
  const overlayHostRef = useRef<HTMLDivElement>(null);
  const [isVocabularyPanelOpen, setIsVocabularyPanelOpen] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [toc, setToc] = useState<NavItem[]>([]);
  const [currentSectionHref, setCurrentSectionHref] = useState<string | undefined>();
  const [readingProgress, setReadingProgress] = useState(0);
  const [currentLocation, setCurrentLocation] = useState(0);
  const [noteSelection, setNoteSelection] = useState<{ draft: SelectionDraft; rect: NonNullable<EpubSelectionPayload["rect"]> } | null>(null);
  const [revealRequest, setRevealRequest] = useState<{ cfi: string; nonce: number } | null>(null);
  const noteSource = useMemo<NoteSourceInput>(() => ({
    key: fileHash,
    kind: "book",
    title: (fileName ?? fileHash).replace(/\.epub$/i, ""),
    fileType: "epub",
    filePath: filePath ?? null,
  }), [fileHash, fileName, filePath]);
  const readerNotes = useReaderNotes(noteSource, (request: RevealRequest) => {
    if (request.anchor.locator.format === "epub") setRevealRequest({ cfi: request.anchor.locator.cfi, nonce: request.nonce });
  });
  const [totalLocations, setTotalLocations] = useState(0);
  const [vocabularyFilter, setVocabularyFilter] =
    useState<VocabularyFilter>("all");
  const [activeWordLookup, setActiveWordLookup] =
    useState<ActiveWordLookup | null>(null);
  const [activeSelectionLookup, setActiveSelectionLookup] =
    useState<ActiveSelectionLookup | null>(null);
  const {
    setFontSize,
    setTheme,
    setFontFamily,
    setLineHeight,
    setContentWidth,
    setSourceLanguage,
    setTargetLanguage,
    setShowHighlights,
    setFocusMode,
    setEpubReadingMode,
    settings,
  } = useReaderSettings(fileHash);
  const {
    entries,
    trackedEntries,
    stats,
    ensureWord,
    setWordStatus,
    cycleWordStatusInverse,
    toggleWordSaved,
    setIndexedWordCount,
  } = useBookVocabulary(fileHash);
  const dictionaryCacheRef = useRef(new Map<string, DictionaryLookupResult>());
  const wordTranslationCacheRef = useRef(new Map<string, string>());
  const selectionTranslationCacheRef = useRef(new Map<string, string>());
  const wordLookupAbortRef = useRef<AbortController | null>(null);
  const selectionLookupAbortRef = useRef<AbortController | null>(null);
  const overlayScrollThreshold = 120;

  useEffect(() => {
    setIsVocabularyPanelOpen(false);
    setIsTocOpen(false);
    setToc([]);
    setVocabularyFilter("all");
    setActiveWordLookup(null);
    setActiveSelectionLookup(null);
  }, [fileHash]);

  useEffect(() => {
    if (settings.focusMode || chromeless) {
      setIsVocabularyPanelOpen(false);
      setIsTocOpen(false);
      setActiveWordLookup(null);
      setActiveSelectionLookup(null);
    }
  }, [chromeless, settings.focusMode]);

  useEffect(() => {
    dictionaryCacheRef.current.clear();
    wordTranslationCacheRef.current.clear();
    selectionTranslationCacheRef.current.clear();
    setActiveWordLookup(null);
    setActiveSelectionLookup(null);
  }, [settings.sourceLanguage, settings.targetLanguage]);

  useEffect(() => {
    return () => {
      wordLookupAbortRef.current?.abort();
      selectionLookupAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      if (settings.focusMode) {
        setFocusMode(false);
        return;
      }

      setActiveWordLookup(null);
      setActiveSelectionLookup(null);
      setIsVocabularyPanelOpen(false);
      setIsTocOpen(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [settings.focusMode, setFocusMode]);

  const handleDismissOverlays = () => {
    setActiveWordLookup(null);
    setActiveSelectionLookup(null);
    setNoteSelection(null);
  };

  const handleWordClick = async ({
    displayWord,
    normalizedWord,
  }: WordInteractionPayload) => {
    ensureWord(normalizedWord, displayWord);
    setActiveSelectionLookup(null);
    cycleWordStatusInverse(normalizedWord, displayWord);
    setActiveWordLookup(null);
  };

  const handleWordRightClick = async ({
    displayWord,
    normalizedWord,
    anchor,
    scrollTop,
  }: WordInteractionPayload) => {
    ensureWord(normalizedWord, displayWord);
    setActiveSelectionLookup(null);

    const cachedDictionary = dictionaryCacheRef.current.get(normalizedWord) || null;
    const cachedTranslation =
      wordTranslationCacheRef.current.get(normalizedWord) || null;

    const wordCountResult = await window.api.getWordCount(fileHash, normalizedWord).catch(() => null);

    setActiveWordLookup({
      anchor,
      displayWord,
      normalizedWord,
      originScrollTop: scrollTop,
      isLoading: true,
      error: null,
      dictionary: cachedDictionary,
      translatedDictionary: null,
      translation: cachedTranslation,
      wordCount: wordCountResult?.count || null,
    });

    wordLookupAbortRef.current?.abort();
    const controller = new AbortController();
    wordLookupAbortRef.current = controller;

    try {
      const { source, translated } = await lookupWithTranslation(
        normalizedWord,
        settings.sourceLanguage,
        settings.targetLanguage,
        controller.signal,
      );

if (controller.signal.aborted) return;

      dictionaryCacheRef.current.set(normalizedWord, source);

      const translationResult = await translateText(
        normalizedWord,
        settings.sourceLanguage,
        settings.targetLanguage,
        controller.signal,
      ).catch(() => null);

      if (translationResult?.translatedText) {
        wordTranslationCacheRef.current.set(normalizedWord, translationResult.translatedText);
      }

      setActiveWordLookup((current) => {
        if (!current || current.normalizedWord !== normalizedWord) return current;
        return {
          ...current,
          isLoading: false,
          dictionary: source,
          translatedDictionary: translated,
          translation: translationResult?.translatedText || cachedTranslation || null,
        };
      });
} catch (err) {
      if (controller.signal.aborted) return;

      const fallbackTranslation = wordTranslationCacheRef.current.get(normalizedWord) || null;

      setActiveWordLookup((current) => {
        if (!current || current.normalizedWord !== normalizedWord) return current;
        return {
          ...current,
          isLoading: false,
          error:
            err instanceof Error
              ? err.message
              : t("epub:viewer.errors.loadDefinitions"),
          translation: fallbackTranslation || current.translation || null,
        };
      });
    }
  };

  const handleSelection = ({
    selectedText,
    anchor,
    scrollTop,
    cfiRange,
    href,
    position,
    rect,
  }: EpubSelectionPayload) => {
    setNoteSelection(cfiRange && rect ? {
      rect,
      draft: {
        source: noteSource,
        anchor: {
          sourceKey: fileHash,
          locator: { format: "epub", cfi: cfiRange, href },
          excerpt: selectedText,
          position: position ?? readingProgress / 100,
          chapter: tocLabelForHref(toc, href),
        },
      },
    } : null);
    const cacheKey = `${settings.sourceLanguage}:${settings.targetLanguage}:${selectedText}`;
    const cachedTranslation = selectionTranslationCacheRef.current.get(cacheKey) || null;

    setActiveWordLookup(null);
    setActiveSelectionLookup({
      anchor,
      selectedText,
      originScrollTop: scrollTop,
      activeAction: "translate",
      isLoading: true,
      error: null,
      translation: cachedTranslation,
      simplifiedText: null,
    });

    selectionLookupAbortRef.current?.abort();
    const controller = new AbortController();
    selectionLookupAbortRef.current = controller;

    translateText(
      selectedText,
      settings.sourceLanguage,
      settings.targetLanguage,
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.translatedText) {
          selectionTranslationCacheRef.current.set(cacheKey, result.translatedText);
        }
        setActiveSelectionLookup((current) =>
          current && current.anchor === anchor
            ? {
                ...current,
                isLoading: false,
                translation: result.translatedText || cachedTranslation || null,
              }
            : current,
        );
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setActiveSelectionLookup((current) =>
          current && current.anchor === anchor
            ? {
                ...current,
                isLoading: false,
                error:
                  err instanceof Error ? err.message : t("epub:viewer.errors.translate"),
              }
            : current,
        );
      });
  };

  const handleViewerScroll = (scrollTop: number) => {
    setActiveWordLookup((current) =>
      current && Math.abs(scrollTop - current.originScrollTop) > overlayScrollThreshold
        ? null
        : current,
    );
    setActiveSelectionLookup((current) =>
      current && Math.abs(scrollTop - current.originScrollTop) > overlayScrollThreshold
        ? null
        : current,
    );
  };

  const handleScrollPositionChange = (_scrollTop: number) => {};

  const handleProgressChange = (percentage: number, total?: number) => {
    setReadingProgress(percentage);
    if (total !== undefined && total > 0) {
      setTotalLocations(total);
      setCurrentLocation(Math.round(total * (percentage / 100)));
    }
  };



  const handleExportCsv = () => {
    if (!trackedEntries.length) {
      toast.error(t("epub:viewer.toasts.noTrackedWords"));
      return;
    }

    const csv = buildCsv(trackedEntries);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = sanitizeExportFileName(fileName);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(t("epub:viewer.toasts.csvExported"));
  };


  const noteTheme = settings.theme === "dark" ? "dark" : "light";
  const noteHighlights = useMemo<EpubNoteHighlight[]>(() => readerNotes.notes.flatMap((note) =>
    note.anchors.flatMap((anchor) => anchor.sourceKey === fileHash && anchor.locator.format === "epub"
      ? [{ id: note.id, cfi: anchor.locator.cfi, fill: highlightFill(note.color, noteTheme) }]
      : [])), [fileHash, noteTheme, readerNotes.notes]);

  const visibleVocabularyEntries = useMemo(
    () =>
      trackedEntries.filter((entry) => {
        if (vocabularyFilter === "all") return true;
        return entry.status === vocabularyFilter;
      }),
    [trackedEntries, vocabularyFilter],
  );
  return (
    <div className="w-full h-full flex flex-col">
      {!settings.focusMode && !chromeless && (
        <ReaderToolbar
          settings={settings}
          isVocabularyPanelOpen={isVocabularyPanelOpen}
          isTocOpen={isTocOpen}
          readingProgress={readingProgress}
          currentLocation={currentLocation}
          totalLocations={totalLocations}
          onFontSizeChange={setFontSize}
          onThemeChange={setTheme}
          onFontFamilyChange={setFontFamily}
          onLineHeightChange={setLineHeight}
          onContentWidthChange={setContentWidth}
          onToggleVocabularyPanel={() =>
            setIsVocabularyPanelOpen((current) => !current)
          }
          onToggleToc={() => setIsTocOpen((current) => !current)}
          onSourceLanguageChange={setSourceLanguage}
          onTargetLanguageChange={setTargetLanguage}
          onShowHighlightsChange={setShowHighlights}
          onFocusModeChange={setFocusMode}
          onEpubReadingModeChange={setEpubReadingMode}
          onPages={onPages}
        />
      )}

      {settings.focusMode && !chromeless && (
        <div className="absolute top-2 right-2 z-50 opacity-0 hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => setFocusMode(false)}
            className="flex items-center gap-2 rounded-sm border border-border-strong bg-overlay px-3 py-2 text-sm text-foreground hover:bg-surface-muted transition"
            title={t("epub:viewer.exitFocusMode")}
          >
            <Focus size={16} />
            {t("epub:viewer.exitFocusModeShort")}
          </button>
        </div>
      )}

      <div ref={overlayHostRef} className="relative flex-1 min-h-0 overflow-hidden">
        <ViewerCore
          key={settings.epubReadingMode}
          epubData={epubData}
          fileHash={fileHash}
          settings={settings}
          vocabularyEntries={entries}
          onWordClick={handleWordClick}
          onWordRightClick={handleWordRightClick}
          onTextSelection={handleSelection}
          onVocabularyIndex={setIndexedWordCount}
          onDismissOverlays={handleDismissOverlays}
          onViewerScroll={handleViewerScroll}
          onScrollPositionChange={handleScrollPositionChange}
          onProgressChange={handleProgressChange}
          onNavigationLoaded={setToc}
          onNavigateToChapter={(href) => setCurrentSectionHref(href)}
          currentSectionHref={currentSectionHref}
          noteHighlights={noteHighlights}
          onNoteHighlightClick={(noteId, rect) => {
            setNoteSelection(null);
            readerNotes.activateNote(noteId, rect);
          }}
          revealRequest={revealRequest}
        />

        {noteSelection && !readerNotes.popoverOpen && (
          <SelectionNoteBar
            rect={noteSelection.rect}
            onHighlight={(color) => {
              void readerNotes.highlight(noteSelection.draft, color);
              setNoteSelection(null);
            }}
            onNote={() => {
              readerNotes.startNote(noteSelection.draft, noteSelection.rect);
              setNoteSelection(null);
              setActiveSelectionLookup(null);
            }}
            attachTitle={readerNotes.attachTarget?.title}
            onAttach={() => {
              void readerNotes.attachToActive(noteSelection.draft);
              setNoteSelection(null);
            }}
          />
        )}
        {readerNotes.overlay}

        {activeWordLookup && (
          <TranslationDock
            googleText={activeWordLookup.displayWord}
            sourceLanguage={settings.sourceLanguage}
            title={activeWordLookup.displayWord}
            subtitle={
              <>
                {activeWordLookup.translatedDictionary?.meanings?.[0]?.partOfSpeech && (
                  <span>{activeWordLookup.translatedDictionary.meanings[0].partOfSpeech}</span>
                )}
                {activeWordLookup.dictionary?.phonetic && (
                  <span>{activeWordLookup.dictionary.phonetic}</span>
                )}
                {activeWordLookup.wordCount !== null && activeWordLookup.wordCount !== undefined && (
                  <span className="ml-2 text-foreground-subtle">
                    {formatNumber(activeWordLookup.wordCount, i18n.language)}{" "}
                    {t("epub:viewer.occurrences", { count: activeWordLookup.wordCount })}
                  </span>
                )}
              </>
            }
            isLoading={activeWordLookup.isLoading}
            translation={activeWordLookup.translation}
            dictionary={activeWordLookup.dictionary}
            translatedDictionary={activeWordLookup.translatedDictionary}
            error={activeWordLookup.error}
            targetLanguage={settings.targetLanguage}
            onClose={handleDismissOverlays}
          />
        )}

        {activeSelectionLookup && (
          <TranslationDock
            googleText={activeSelectionLookup.selectedText}
            sourceLanguage={settings.sourceLanguage}
            title={t("epub:viewer.selectedExcerpt")}
            subtitle={<span className="line-clamp-2">{activeSelectionLookup.selectedText}</span>}
            isLoading={activeSelectionLookup.isLoading}
            translation={activeSelectionLookup.translation}
            simplifiedText={activeSelectionLookup.simplifiedText}
            error={activeSelectionLookup.error}
            targetLanguage={settings.targetLanguage}
            onClose={handleDismissOverlays}
          />
        )}

        <VocabularyPanel
          isOpen={isVocabularyPanelOpen}
          fileName={fileName}
          entries={visibleVocabularyEntries}
          stats={stats}
          filter={vocabularyFilter}
          onFilterChange={setVocabularyFilter}
          onStatusChange={(word, status) => setWordStatus(word, status)}
          onToggleSaved={(word) => toggleWordSaved(word)}
          onExportCsv={handleExportCsv}
          onClose={() => setIsVocabularyPanelOpen(false)}
        />

        <TableOfContents
          isOpen={isTocOpen}
          toc={toc}
          currentHref={currentSectionHref}
          onSelectChapter={(href) => {
            setCurrentSectionHref(href);
            setIsTocOpen(false);
          }}
          onClose={() => setIsTocOpen(false)}
        />
      </div>
    </div>
  );
}
