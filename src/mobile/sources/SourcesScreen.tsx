import { Download, Folder, FolderOpen, FolderPlus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { useMobileConfirm } from "../MobileConfirmDialog";
import { LyceumFiles, nativePaths, supportsNativeFiles, type NativeBookFolder } from "../platform/nativeFiles";
import { pickPersistentSourceFolder, releasePersistentSourceFolder, supportsPersistentSourceFolders } from "../sourceFolderBridge";
import type { MobileSourceFolder } from "../types";
import { Button, IconButton, ListItem, SectionHeader, TopAppBar } from "../ui/components";
import { humanizeError } from "../ui/humanError";
import { onSourceScanFinished, rescanSourceFolders } from "./useSourceFolderSync";

export function makeSourceFolder(name: string, extra: Partial<MobileSourceFolder>): MobileSourceFolder {
  const now = new Date().toISOString();
  return { id: `source_${Date.now()}_${Math.random().toString(16).slice(2)}`, name, createdAt: now, lastImportedAt: now, lastFileCount: 0, ...extra };
}

/** Requests All files access and, when granted, adds the Download folder (watched). */
export async function enableDeviceAccess(): Promise<boolean> {
  if (!supportsNativeFiles()) return false;
  const current = await LyceumFiles.storageAccess();
  if (current.granted) return true;
  const result = await LyceumFiles.requestStorageAccess();
  return result.granted;
}

/**
 * Where books come from. With All files access, Lyceum reads folders in
 * place, suggests folders that contain books and watches Download. Without it
 * a folder can still be chosen through the system picker.
 */
export default function SourcesScreen() {
  const { t } = useTranslation();
  const confirm = useMobileConfirm();
  const { state, setState, goBack, importSources } = useMobileApp();
  const [granted, setGranted] = useState<boolean | null>(null);
  const [suggestions, setSuggestions] = useState<NativeBookFolder[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshAccess = useCallback(async () => {
    if (!supportsNativeFiles()) { setGranted(false); return; }
    const access = await LyceumFiles.storageAccess().catch(() => ({ granted: false }));
    setGranted(access.granted);
  }, []);

  useEffect(() => {
    void refreshAccess();
    const onVisible = () => { if (document.visibilityState === "visible") void refreshAccess(); };
    document.addEventListener("visibilitychange", onVisible);
    const off = onSourceScanFinished(() => setScanning(false));
    return () => { document.removeEventListener("visibilitychange", onVisible); off(); };
  }, [refreshAccess]);

  const addPathFolder = useCallback(async (path: string, name: string, watch: boolean) => {
    if (state.sourceFolders.some((source) => source.path === path)) return;
    const folder = makeSourceFolder(name, { path, watch });
    setState((current) => ({ ...current, sourceFolders: [...current.sourceFolders, folder] }));
    const paths = [...state.sourceFolders, folder].filter((source) => source.path && source.watch !== false).map((source) => source.path as string);
    await LyceumFiles.watch({ paths }).catch(() => undefined);
    setScanning(true);
    // Let the state settle before the scan reads it.
    window.setTimeout(() => { void rescanSourceFolders(folder.id).finally(() => setScanning(false)); }, 50);
  }, [setState, state.sourceFolders]);

  useEffect(() => {
    if (!granted) return;
    let cancelled = false;
    void (async () => {
      const paths = await nativePaths();
      if (!state.sourceFolders.some((source) => source.path === paths.download) && !localStorage.getItem("lyceum-mobile-download-declined")) {
        await addPathFolder(paths.download, "Download", true);
      }
      const found = await LyceumFiles.discoverBookFolders({ maxDepth: 4 }).catch(() => ({ root: "", folders: [] }));
      if (!cancelled) setSuggestions(found.folders.filter((folder) => !state.sourceFolders.some((source) => source.path === folder.path) && folder.path !== paths.download).slice(0, 8));
    })();
    return () => { cancelled = true; };
    // Suggestions are computed once per grant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granted]);

  const grant = async () => {
    setError(null);
    try {
      const ok = await enableDeviceAccess();
      setGranted(ok);
    } catch (reason) {
      setError(humanizeError(reason));
    }
  };

  const pickFolder = async () => {
    setError(null);
    try {
      const picked = await pickPersistentSourceFolder();
      if (state.sourceFolders.some((source) => source.nativeUri === picked.uri)) return;
      setState((current) => ({ ...current, sourceFolders: [...current.sourceFolders, makeSourceFolder(picked.name, { nativeUri: picked.uri })] }));
      // Folders picked through the system are imported as offline copies.
      const { scanPersistentSourceFolder } = await import("../sourceFolderBridge");
      const scan = await scanPersistentSourceFolder(picked.uri);
      await importSources(scan.files.map((file) => ({ uri: file.uri, name: file.name, size: file.size, mimeType: file.mimeType })));
    } catch (reason) {
      if (!/cancel/i.test(String(reason))) setError(humanizeError(reason));
    }
  };

  const removeSource = async (source: MobileSourceFolder) => {
    const count = state.books.filter((book) => book.sourceFolderId === source.id).length;
    const ok = await confirm(t("mobile:m3.sources.removeConfirm", { name: source.name, count }));
    if (!ok) return;
    if (source.nativeUri) await releasePersistentSourceFolder(source.nativeUri).catch(() => undefined);
    if (source.name === "Download") localStorage.setItem("lyceum-mobile-download-declined", "1");
    setState((current) => ({
      ...current,
      sourceFolders: current.sourceFolders.filter((item) => item.id !== source.id),
      // Books read in place leave with their folder; offline copies stay.
      books: current.books.filter((book) => !(book.sourceFolderId === source.id && book.sourceUri && !book.storagePath)),
    }));
  };

  const countFor = (source: MobileSourceFolder) => state.books.filter((book) => book.sourceFolderId === source.id).length;

  return (
    <div className="min-h-[100dvh] bg-background" data-testid="sources-screen">
      <TopAppBar title={t("mobile:m3.sources.title")} onBack={goBack} backLabel={t("mobile:m3.actions.back")}
        actions={granted ? <IconButton icon={RefreshCw} label={t("mobile:m3.sources.rescan")} className={scanning ? "animate-spin" : ""} onClick={() => { setScanning(true); void rescanSourceFolders().finally(() => setScanning(false)); }} /> : undefined} />
      <div className="m-screen">
        {granted === false && supportsNativeFiles() && (
          <section className="m-card m-card--pad" data-testid="storage-access-card">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary-muted text-primary"><ShieldCheck size={24} /></span>
            <h2 className="m-title mt-3">{t("mobile:m3.sources.accessTitle")}</h2>
            <p className="m-body mt-2 text-foreground-muted">{t("mobile:m3.sources.accessBody")}</p>
            <ul className="m-caption mt-3 list-disc space-y-1 pl-5">
              <li>{t("mobile:m3.sources.accessPoint1")}</li>
              <li>{t("mobile:m3.sources.accessPoint2")}</li>
              <li>{t("mobile:m3.sources.accessPoint3")}</li>
            </ul>
            <Button block className="mt-4" onClick={grant} data-testid="grant-access">{t("mobile:m3.sources.accessButton")}</Button>
            <p className="m-caption mt-2 text-center">{t("mobile:m3.sources.accessFallback")}</p>
          </section>
        )}
        {error && <p className="mt-3 rounded-xl bg-destructive-muted p-3 text-sm text-destructive" role="alert">{error}</p>}

        {state.sourceFolders.length > 0 && (
          <section className="m-section">
            <SectionHeader title={t("mobile:m3.sources.yourFolders")} />
            <div className="m-card">
              {state.sourceFolders.map((source) => (
                <ListItem key={source.id} icon={source.name === "Download" ? Download : Folder} title={source.name}
                  subtitle={[t("mobile:m3.sources.bookCount", { count: countFor(source) }), source.path ? (source.watch !== false ? t("mobile:m3.sources.watched") : t("mobile:m3.sources.inPlace")) : t("mobile:m3.sources.copied")].join(" · ")}
                  trailing={<IconButton icon={Trash2} label={t("mobile:m3.sources.remove")} onClick={() => { void removeSource(source); }} size={19} />} />
              ))}
            </div>
          </section>
        )}

        {granted && suggestions && suggestions.length > 0 && (
          <section className="m-section">
            <SectionHeader title={t("mobile:m3.sources.suggested")} />
            <div className="m-card">
              {suggestions.map((folder) => (
                <ListItem key={folder.path} icon={FolderOpen} title={folder.name} subtitle={t("mobile:m3.sources.suggestedCount", { count: folder.count })}
                  trailing={<Button variant="tonal" small onClick={() => { setSuggestions((current) => current?.filter((item) => item.path !== folder.path) ?? null); void addPathFolder(folder.path, folder.name, true); }}>{t("mobile:m3.actions.add")}</Button>} testId="suggested-folder" />
              ))}
            </div>
          </section>
        )}
        {granted && suggestions === null && <div className="m-skeleton mt-6 h-32 rounded-[22px]" />}

        {supportsPersistentSourceFolders() && (
          <section className="m-section">
            <Button variant="outline" block icon={FolderPlus} onClick={pickFolder}>{t("mobile:m3.sources.pickFolder")}</Button>
            <p className="m-caption mt-2 text-center">{t("mobile:m3.sources.pickFolderHint")}</p>
          </section>
        )}
        {scanning && <p className="m-caption mt-4 text-center" role="status">{t("mobile:m3.sources.scanning")}</p>}
      </div>
    </div>
  );
}
