import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, CloudCheck, CloudUpload, Folder, LoaderCircle, Search } from "lucide-react";
import AnimatedModal from "../../../../components/ui/AnimatedModal";
import { InfoHint } from "../../../../components/ui/Tip";
import { useTranslation } from "../../../../i18n";
import { formatFileSize } from "../../utils";

type Candidate = NonNullable<Awaited<ReturnType<typeof window.api.getDriveBackupCandidates>>["candidates"]>[number];

export interface DriveBackupRequest {
  skipExistingAnywhere: boolean;
  /** Undefined = the whole library. */
  fileHashes?: string[];
}

interface FolderNode {
  key: string;
  name: string;
  /** Top-level node for the library itself or for files outside every root: shown translated. */
  special?: "library" | "other";
  folders: FolderNode[];
  books: Candidate[];
  /** Every book hash in this folder and below. */
  hashes: string[];
}

type Mode = "all" | "choose";

const SELECTION_KEY = "lyceum.drive.backupSelection";
const BOOKS_PER_FOLDER = 200;

interface SavedSelection {
  mode: Mode;
  /** Folders that were fully selected: new books in them are selected next time too. */
  folders: string[];
  hashes: string[];
}

function readSaved(): SavedSelection | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SELECTION_KEY) || "null") as SavedSelection | null;
    return saved && Array.isArray(saved.hashes) && Array.isArray(saved.folders) ? saved : null;
  } catch {
    return null;
  }
}

function buildFolderTree(candidates: Candidate[]): FolderNode[] {
  const root: FolderNode = { key: "", name: "", folders: [], books: [], hashes: [] };
  const index = new Map<string, FolderNode>([["", root]]);
  for (const book of candidates) {
    let parent = root;
    let key = "";
    for (const segment of book.folder) {
      key = key ? `${key}/${segment}` : segment;
      let node = index.get(key);
      if (!node) {
        node = { key, name: segment, folders: [], books: [], hashes: [] };
        if (key === segment && book.root !== "source") node.special = book.root;
        index.set(key, node);
        parent.folders.push(node);
      }
      parent = node;
    }
    parent.books.push(book);
  }
  const finish = (node: FolderNode): string[] => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    node.books.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
    node.hashes = [...node.books.map((book) => book.fileHash), ...node.folders.flatMap(finish)];
    return node.hashes;
  };
  finish(root);
  return root.folders.length === 0 && root.books.length > 0 ? [root] : root.folders;
}

function collectFolders(nodes: FolderNode[], into = new Map<string, FolderNode>()) {
  for (const node of nodes) {
    into.set(node.key, node);
    collectFolders(node.folders, into);
  }
  return into;
}

/**
 * Backup to Drive: the whole library, or the folders and books the reader
 * ticks. The choice is remembered, and a folder ticked as a whole keeps
 * including the books added to it later, so running the backup again works
 * like a sync of those folders.
 */
export default function DriveBackupDialog({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: (request: DriveBackupRequest) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>(() => readSaved()?.mode ?? "all");
  const [skipAnywhere, setSkipAnywhere] = useState(true);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    let canceled = false;
    setCandidates(null);
    setError(null);
    setQuery("");
    void window.api.getDriveBackupCandidates().then((response) => {
      if (canceled) return;
      if (!response.success || !response.candidates) {
        setError(response.error || t("library:drive.errors.backupFailed"));
        return;
      }
      const list = response.candidates;
      setCandidates(list);
      const tree = buildFolderTree(list);
      const folders = collectFolders(tree);
      const saved = readSaved();
      const known = new Set(list.map((book) => book.fileHash));
      const next = new Set<string>((saved?.hashes ?? []).filter((hash) => known.has(hash)));
      for (const key of saved?.folders ?? []) for (const hash of folders.get(key)?.hashes ?? []) next.add(hash);
      setSelected(next);
      setExpanded(new Set(tree.map((node) => node.key)));
    });
    return () => {
      canceled = true;
    };
  }, [open, t]);

  const tree = useMemo(() => (candidates ? buildFolderTree(candidates) : []), [candidates]);
  const inDrive = useMemo(() => new Set((candidates ?? []).filter((book) => book.inDrive).map((book) => book.fileHash)), [candidates]);

  const needle = query.trim().toLocaleLowerCase();
  const matches = (book: Candidate) =>
    !needle || `${book.title} ${book.author ?? ""} ${book.fileName}`.toLocaleLowerCase().includes(needle);

  const scope = mode === "all" ? (candidates ?? []).map((book) => book.fileHash) : [...selected];
  const toSend = scope.filter((hash) => !inDrive.has(hash)).length;

  const toggleHashes = (hashes: string[], on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const hash of hashes) {
        if (on) next.add(hash);
        else next.delete(hash);
      }
      return next;
    });
  };

  const toggleExpanded = (key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const confirm = () => {
    const folders = [...collectFolders(tree).values()]
      .filter((node) => node.hashes.length > 0 && node.hashes.every((hash) => selected.has(hash)))
      .map((node) => node.key);
    localStorage.setItem(SELECTION_KEY, JSON.stringify({ mode, folders, hashes: [...selected] } satisfies SavedSelection));
    onConfirm({ skipExistingAnywhere: skipAnywhere, fileHashes: mode === "all" ? undefined : [...selected] });
  };

  const renderFolder = (node: FolderNode, depth: number) => {
    const visibleBooks = node.books.filter(matches);
    const hasMatch = (folder: FolderNode): boolean => folder.books.some(matches) || folder.folders.some(hasMatch);
    if (needle && !hasMatch(node)) return null;
    const isOpen = Boolean(needle) || expanded.has(node.key);
    const count = node.hashes.filter((hash) => selected.has(hash)).length;
    const state = count === 0 ? "none" : count === node.hashes.length ? "all" : "some";
    const allInDrive = node.hashes.length > 0 && node.hashes.every((hash) => inDrive.has(hash));
    return (
      <li key={node.key}>
        <div className="flex items-center gap-1.5 rounded-sm py-1 pr-2 hover:bg-surface-muted" style={{ paddingLeft: depth * 16 + 4 }}>
          <button
            type="button"
            onClick={() => toggleExpanded(node.key)}
            aria-label={node.special ? t(`library:drive.backupDialog.root.${node.special}`) : node.name}
            className="grid h-5 w-5 cursor-pointer place-items-center rounded-sm text-foreground-subtle hover:text-foreground"
          >
            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <input
            type="checkbox"
            checked={state === "all"}
            ref={(element) => {
              if (element) element.indeterminate = state === "some";
            }}
            onChange={() => toggleHashes(node.hashes, state !== "all")}
            aria-label={node.special ? t(`library:drive.backupDialog.root.${node.special}`) : node.name}
            className="accent-primary"
          />
          <Folder size={14} className="flex-shrink-0 text-foreground-subtle" />
          <button type="button" onClick={() => toggleExpanded(node.key)} className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm">
            {node.special ? t(`library:drive.backupDialog.root.${node.special}`) : node.name}
          </button>
          {allInDrive && <CloudCheck size={14} className="flex-shrink-0 text-primary" aria-label={t("library:drive.backupDialog.inDrive")} />}
          <span className="flex-shrink-0 text-[11px] tabular-nums text-foreground-subtle">
            {count > 0 ? `${count}/${node.hashes.length}` : node.hashes.length}
          </span>
        </div>
        {isOpen && (
          <ul>
            {node.folders.map((child) => renderFolder(child, depth + 1))}
            {visibleBooks.slice(0, needle ? undefined : BOOKS_PER_FOLDER).map((book) => (
              <li key={book.fileHash}>
                <label
                  className="flex cursor-pointer items-center gap-1.5 rounded-sm py-1 pr-2 hover:bg-surface-muted"
                  style={{ paddingLeft: (depth + 1) * 16 + 4 + 20 }}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(book.fileHash)}
                    onChange={(event) => toggleHashes([book.fileHash], event.target.checked)}
                    className="accent-primary"
                  />
                  <span className="min-w-0 flex-1 truncate text-sm" title={book.fileName}>
                    {book.title}
                    {book.author && <span className="text-foreground-subtle"> · {book.author}</span>}
                  </span>
                  {book.inDrive && <CloudCheck size={14} className="flex-shrink-0 text-primary" aria-label={t("library:drive.backupDialog.inDrive")} />}
                  <span className="flex-shrink-0 text-[11px] tabular-nums text-foreground-subtle">{formatFileSize(book.size)}</span>
                </label>
              </li>
            ))}
            {!needle && visibleBooks.length > BOOKS_PER_FOLDER && (
              <li className="py-1 text-[11px] text-foreground-subtle" style={{ paddingLeft: (depth + 1) * 16 + 24 }}>
                {t("library:drive.backupDialog.more", { count: visibleBooks.length - BOOKS_PER_FOLDER })}
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <AnimatedModal open={open} onBackdropClick={onCancel} ariaLabel={t("library:drive.backupDialog.title")} className="w-full max-w-2xl">
      <div className="flex max-h-[82vh] flex-col rounded-sm border border-border bg-overlay p-5 shadow-xl">
        <div className="mb-3 flex items-center gap-2">
          <CloudUpload size={18} className="text-primary" />
          <h2 className="text-base font-semibold">{t("library:drive.backupDialog.title")}</h2>
          <InfoHint
            text={[
              t("library:drive.backupDialog.body"),
              t("library:drive.backupDialog.structure"),
              t("library:drive.backupDialog.incremental"),
              t("library:drive.backupDialog.metadata"),
            ].join(" ")}
          />
        </div>

        <div role="radiogroup" className="mb-3 grid grid-cols-2 gap-2">
          {(["all", "choose"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={`cursor-pointer rounded-sm border px-3 py-2 text-left text-sm ${
                mode === value ? "border-primary bg-primary-muted text-foreground" : "border-border text-foreground-muted hover:bg-surface-muted"
              }`}
            >
              {t(value === "all" ? "library:drive.backupDialog.modeAll" : "library:drive.backupDialog.modeChoose")}
            </button>
          ))}
        </div>

        {error ? (
          <p className="mb-3 rounded-sm bg-surface-muted px-3 py-2 text-sm text-destructive">{error}</p>
        ) : !candidates ? (
          <div className="mb-3 flex items-center gap-2 px-1 py-6 text-sm text-foreground-subtle">
            <LoaderCircle size={15} className="animate-spin" />
            {t("library:drive.backupDialog.checking")}
          </div>
        ) : mode === "choose" ? (
          <div className="mb-3 flex min-h-0 flex-1 flex-col rounded-sm border border-border">
            <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
              <Search size={13} className="text-foreground-subtle" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("library:drive.backupDialog.search")}
                className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-foreground-subtle"
              />
              <button
                type="button"
                onClick={() => toggleHashes(tree.flatMap((node) => node.hashes), selected.size === 0)}
                className="cursor-pointer text-[11px] text-foreground-subtle hover:text-foreground"
              >
                {t(selected.size === 0 ? "library:drive.backupDialog.selectAll" : "library:drive.backupDialog.selectNone")}
              </button>
            </div>
            <ul className="min-h-[14rem] flex-1 overflow-y-auto p-1">{tree.map((node) => renderFolder(node, 0))}</ul>
          </div>
        ) : null}

        {candidates && (
          <p className="mb-3 flex items-center gap-2 text-sm text-foreground-muted">
            <CloudCheck size={15} className="text-primary" />
            {t(mode === "all" ? "library:drive.backupDialog.summaryAll" : "library:drive.backupDialog.summary", { count: scope.length, pending: toSend })}
          </p>
        )}

        <label className="mb-4 flex cursor-pointer items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={skipAnywhere}
            onChange={(event) => setSkipAnywhere(event.target.checked)}
            className="mt-0.5 accent-primary"
          />
          <span className="inline-flex items-center gap-1">
            {t("library:drive.backupDialog.skipAnywhere")}
            <InfoHint text={t("library:drive.backupDialog.skipAnywhereHint")} />
          </span>
        </label>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="cursor-pointer rounded-sm px-3 py-2 text-xs text-foreground-muted hover:bg-surface-muted">
            {t("common:actions.cancel")}
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={!candidates || scope.length === 0}
            className="flex cursor-pointer items-center gap-2 rounded-sm bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CloudUpload size={14} />
            {t("library:drive.backupDialog.start", { count: scope.length })}
          </button>
        </div>
      </div>
    </AnimatedModal>
  );
}
