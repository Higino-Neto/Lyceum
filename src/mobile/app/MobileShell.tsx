import { BookOpen, GraduationCap, Library, LineChart, type LucideIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Toaster } from "react-hot-toast";
import { useTranslation, type TranslationKey } from "../../i18n";
import { startDeviceSync } from "../../features/device-sync/syncController";
import { canReadAsLyceum } from "../learning/learningSupport";
import { useMobileConfirm } from "../MobileConfirmDialog";
import { backAction, currentRoute, initialRouterState, rootTab, routerReducer, type MobileRoute, type MobileTabId, type RouterAction } from "../navigation/router";
import { closeTopLayer, dispatchLegacyBack } from "../navigation/layers";
import { setReadingLogApiProvider } from "../sessions/sessionService";
import type { ReadingSession } from "../sessions/sessionModel";
import type { MobileBook, MobileLibraryState } from "../types";
import { SnackbarProvider, useSnackbar } from "../ui/Snackbar";
import { haptic } from "../ui/haptics";
import { useMobileAuth } from "../useMobileAuth";
import { useMobileLibrary } from "../useMobileLibrary";
import { useMobileUpdater } from "../useMobileUpdater";
import { MobileAppContext, type MobileAppContextValue } from "./appContext";
import { useBookImport } from "./useBookImport";
import { useBookIntakeQueue } from "./useBookIntakeQueue";
import { deleteOwnedBookFiles } from "../library/importBooks";
import { nativePaths, supportsNativeFiles } from "../platform/nativeFiles";
import HomeScreen from "../screens/HomeScreen";
import { ImportProgress } from "./ImportProgress";
import { SessionSummarySheet } from "../reader/SessionSummarySheet";
import { recoverOpenSession } from "../reader/sessionRecovery";
import { useSourceFolderSync } from "../sources/useSourceFolderSync";
import { hasCompletedOnboarding } from "../screens/onboardingState";
import "../ui/ui.css";

const LibraryScreen = lazy(() => import("../screens/LibraryScreen"));
const ProgressScreen = lazy(() => import("../screens/ProgressScreen"));
const LearnScreen = lazy(() => import("../screens/LearnScreen"));
const ProfileScreen = lazy(() => import("../screens/ProfileScreen"));
const ReaderScreen = lazy(() => import("../reader/ReaderScreen"));
const SourcesScreen = lazy(() => import("../sources/SourcesScreen"));
const OnboardingScreen = lazy(() => import("../screens/OnboardingScreen"));

const TABS: Array<{ id: MobileTabId; label: TranslationKey; icon: LucideIcon }> = [
  { id: "home", label: "mobile:m3.tabs.home", icon: BookOpen },
  { id: "library", label: "mobile:m3.tabs.library", icon: Library },
  { id: "learn", label: "mobile:m3.tabs.learn", icon: GraduationCap },
  { id: "progress", label: "mobile:m3.tabs.progress", icon: LineChart },
];

declare global {
  interface Window {
    /** Called by MainActivity for the Android back button; true when handled. */
    lyceumHandleBack?: () => boolean;
  }
}

function StartupSkeleton() {
  return (
    <div className="m-app px-4 pt-[max(20px,env(safe-area-inset-top))]" aria-busy="true">
      <div className="flex items-center justify-between"><div className="m-skeleton h-8 w-40" /><div className="m-skeleton h-10 w-10 rounded-full" /></div>
      <div className="m-skeleton mt-6 h-52 rounded-[22px]" />
      <div className="m-skeleton mt-4 h-24 rounded-[22px]" />
    </div>
  );
}

function routeKey(route: MobileRoute) {
  return route.name === "reader" ? `reader:${route.bookId}:${route.mode}` : route.name;
}

function Shell() {
  const { t } = useTranslation();
  const confirm = useMobileConfirm();
  const snackbar = useSnackbar();
  const { state, setState, stateRef, repositoryReady, flush } = useMobileLibrary();
  const auth = useMobileAuth();
  const updater = useMobileUpdater();
  const [router, dispatchRaw] = useReducer(routerReducer, undefined, () => initialRouterState());
  const routerRef = useRef(router);
  routerRef.current = router;
  const [isOnline, setIsOnline] = useState(() => navigator.onLine !== false);
  const [summary, setSummary] = useState<ReadingSession | null>(null);
  const [onboardingChecked, setOnboardingChecked] = useState(false);

  const dispatch = useCallback((action: RouterAction) => {
    dispatchRaw(action);
  }, []);
  const navigate = useCallback((route: MobileRoute) => dispatch({ type: "push", route }), [dispatch]);
  const setTab = useCallback((tab: MobileTabId) => { haptic("selection"); dispatch({ type: "tab", tab }); }, [dispatch]);
  const goBack = useCallback(() => {
    const action = backAction(routerRef.current);
    if (action) dispatch(action);
  }, [dispatch]);

  // Android back: legacy listeners, then overlays, then the navigation stack.
  useEffect(() => {
    window.lyceumHandleBack = () => {
      if (dispatchLegacyBack()) return true;
      if (closeTopLayer()) return true;
      const action = backAction(routerRef.current);
      if (!action) return false;
      dispatch(action);
      return true;
    };
    return () => { delete window.lyceumHandleBack; };
  }, [dispatch]);

  useEffect(() => {
    if (supportsNativeFiles()) void nativePaths().catch(() => undefined);
    const update = () => setIsOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  useEffect(() => {
    if (repositoryReady) void recoverOpenSession();
  }, [repositoryReady]);

  useEffect(() => {
    if (!repositoryReady || onboardingChecked) return;
    setOnboardingChecked(true);
    if (!hasCompletedOnboarding() && stateRef.current.books.length === 0) dispatch({ type: "reset", route: { name: "onboarding" } });
  }, [dispatch, onboardingChecked, repositoryReady, stateRef]);

  const openBook = useCallback((bookId: string, mode?: "reader" | "learning") => {
    const book = stateRef.current.books.find((item) => item.id === bookId);
    if (!book) return;
    // Scanned PDFs have no real text: never send them to the learning reader on their own.
    const remembered = book.lastReaderMode === "learning" && canReadAsLyceum(book) && book.textQuality !== "low" ? "learning" : "reader";
    const chosen = mode ?? remembered;
    setState((current) => ({
      ...current,
      selectedBookId: bookId,
      books: current.books.map((item) => (item.id === bookId ? { ...item, lastOpenedAt: new Date().toISOString(), lastReaderMode: chosen, readingStatus: item.readingStatus === "want" || !item.readingStatus ? "reading" : item.readingStatus } : item)),
    }));
    dispatch({ type: "push", route: { name: "reader", bookId, mode: chosen } });
  }, [dispatch, setState, stateRef]);

  const updateBook = useCallback((bookId: string, patch: Partial<MobileBook>) => {
    setState((current) => ({
      ...current,
      books: current.books.map((book) => (book.id === bookId ? { ...book, ...patch, updatedAt: new Date().toISOString() } : book)),
      categories: patch.category && !current.categories.includes(patch.category) ? [...current.categories, patch.category] : current.categories,
    }));
  }, [setState]);

  const removeBooks = useCallback(async (bookIds: string[]) => {
    const ids = new Set(bookIds);
    const targets = stateRef.current.books.filter((book) => ids.has(book.id));
    if (!targets.length) return;
    const ok = await confirm(targets.length === 1 ? t("mobile:m3.library.deleteOne", { title: targets[0].title }) : t("mobile:m3.library.deleteMany", { count: targets.length }));
    if (!ok) return;
    setState((current) => ({ ...current, books: current.books.filter((book) => !ids.has(book.id)) }));
    for (const book of targets) await deleteOwnedBookFiles(book);
    haptic("medium");
    snackbar.show({ message: t("mobile:m3.library.deleted", { count: targets.length }) });
  }, [confirm, setState, snackbar, stateRef, t]);

  const moveBooks = useCallback((bookIds: string[], folderId?: string) => {
    const ids = new Set(bookIds);
    setState((current) => ({ ...current, books: current.books.map((book) => (ids.has(book.id) ? { ...book, folderId, updatedAt: new Date().toISOString() } : book)) }));
  }, [setState]);

  const notify = useCallback((message: string, action?: { label: string; run: () => void }) => {
    snackbar.show({ message, actionLabel: action?.label, onAction: action?.run });
  }, [snackbar]);

  const importer = useBookImport({ stateRef, ready: repositoryReady, setState, onOpen: openBook, notify });
  const route = currentRoute(router);
  useBookIntakeQueue({ books: state.books, ready: repositoryReady, paused: route.name === "reader", setState });
  useSourceFolderSync({ ready: repositoryReady, stateRef, setState, importSources: importer.importSources, notify, openBook });

  // Sessions sync to the account's reading log when signed in.
  useEffect(() => {
    if (!auth.sessionEmail) {
      setReadingLogApiProvider(null);
      return;
    }
    setReadingLogApiProvider(async () => {
      const api = await import("../../api/database");
      return {
        categories: () => api.getCategories(),
        readings: () => api.getUserReadings(),
        create: (input) => api.createReadingEntry(input.title, input.pages, input.date, input.minutes, input.categoryId, null),
        update: (id, input) => api.updateReadingEntry(id, input.title, input.pages, input.date, input.minutes, input.categoryId),
        remove: (id) => api.deleteReadingEntry(id),
      };
    });
  }, [auth.sessionEmail]);

  // Device sync: books sent from the user's other devices, vocabulary merge.
  const receiveRef = useRef(importer.importReceivedFile);
  receiveRef.current = importer.importReceivedFile;
  useEffect(() => {
    if (!repositoryReady || !auth.sessionEmail) return undefined;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("../learning/learningRuntime").then(({ getMobileLearningClient }) => {
      if (cancelled) return;
      stop = startDeviceSync({ platform: "mobile", learningClient: getMobileLearningClient, receiveBook: (file) => receiveRef.current(file) });
    });
    return () => { cancelled = true; stop?.(); };
  }, [auth.sessionEmail, repositoryReady]);

  const value = useMemo<MobileAppContextValue>(() => ({
    state, setState, flush, router, navigate, dispatch, goBack, setTab, openBook, updateBook, removeBooks, moveBooks,
    importer: { jobs: importer.jobs, pickFiles: importer.pickFiles, cancel: importer.cancel, clearFinished: importer.clearFinished },
    auth, updater, isOnline,
    showSessionSummary: setSummary,
    importSources: importer.importSources,
  }), [importer.importSources, auth, dispatch, flush, goBack, importer.cancel, importer.clearFinished, importer.jobs, importer.pickFiles, isOnline, moveBooks, navigate, openBook, removeBooks, router, setState, setTab, state, updateBook, updater]);

  if (!repositoryReady || !auth.authReady) return <StartupSkeleton />;

  const tab = rootTab(router);
  const showTabs = route.name === "tabs";

  return (
    <MobileAppContext.Provider value={value}>
      <div className="m-app lyceum-app">
        <Toaster position="top-center" toastOptions={{ duration: 4000, style: { background: "var(--surface)", border: "1px solid var(--border)", color: "var(--foreground)", borderRadius: "14px" } }} />
        <Suspense fallback={<div className="min-h-[60dvh]" />}>
          {route.name === "tabs" && (
            <main key={tab} data-testid={`screen-${tab}`}>
              {tab === "home" && <HomeScreen />}
              {tab === "library" && <LibraryScreen />}
              {tab === "learn" && <LearnScreen />}
              {tab === "progress" && <ProgressScreen />}
            </main>
          )}
          {route.name === "reader" && <ReaderScreen key={routeKey(route)} bookId={route.bookId} mode={route.mode} />}
          {route.name === "profile" && <div className="m-route-enter"><ProfileScreen /></div>}
          {route.name === "sources" && <div className="m-route-enter"><SourcesScreen /></div>}
          {route.name === "onboarding" && <OnboardingScreen />}
        </Suspense>
        {showTabs && (
          <nav className="m-tabbar" aria-label={t("mobile:account.primaryNavAriaLabel")}>
            {TABS.map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.id} type="button" className="m-tab" aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)} data-testid={`tab-${item.id}`}>
                  <span className="m-tab-pill"><Icon size={22} aria-hidden="true" /></span>
                  <span>{t(item.label)}</span>
                </button>
              );
            })}
          </nav>
        )}
        <ImportProgress />
        {summary && <SessionSummarySheet session={summary} onClose={() => setSummary(null)} />}
        {!isOnline && showTabs && <div className="fixed inset-x-0 top-0 z-50 bg-warning px-4 pb-1 pt-[max(4px,env(safe-area-inset-top))] text-center text-xs font-semibold text-warning-foreground" role="status">{t("mobile:m3.offline")}</div>}
      </div>
    </MobileAppContext.Provider>
  );
}

export default function MobileShell() {
  return (
    <SnackbarProvider>
      <Shell />
    </SnackbarProvider>
  );
}

export type { MobileLibraryState };
