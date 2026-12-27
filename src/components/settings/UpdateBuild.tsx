import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useTranslation } from "../../i18n";
import { InfoHint } from "../ui/Tip";
import { SettingsSection } from "./SettingsSection";

const BUTTON = "inline-flex h-9 shrink-0 items-center gap-2 rounded border border-border-strong bg-surface px-3 text-sm font-medium text-foreground transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";
const MAIN_BUTTON = "inline-flex h-9 shrink-0 items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50";

/** What the build and the package manager are writing, live. */
export function UpdateLog({ running, failed }: { running: boolean; failed: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const following = useRef(true);

  useEffect(() => {
    let live = false;
    const stop = window.api?.onUpdatesOutput?.((piece: string | null) => {
      live = true;
      setText((now) => (piece === null ? "" : (now + piece).slice(-200_000)));
    });
    void window.api?.updatesGetLog?.().then((before: string) => { if (!live && before) setText(before); });
    return () => stop?.();
  }, []);
  useEffect(() => { if (running || failed) setOpen(true); }, [running, failed]);
  useEffect(() => {
    // Stays at the end, unless the person scrolled up to read.
    if (box.current && following.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, open]);

  if (!text) return null;
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="mt-4 rounded border border-border bg-background">
      <div className="flex h-9 items-center justify-between pr-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-full flex-1 items-center gap-1.5 px-2 text-xs font-medium text-foreground-muted hover:text-foreground">
          <ChevronRight size={14} className={open ? "rotate-90" : ""} aria-hidden />
          {t("settings:updates.log")}
        </button>
        <button type="button" onClick={() => void copy()} aria-label={t("settings:updates.copyLog")} title={t("settings:updates.copyLog")} className="flex h-7 w-7 items-center justify-center rounded text-foreground-subtle hover:bg-surface-muted hover:text-foreground">
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      {open && (
        <pre
          ref={box}
          tabIndex={0}
          onScroll={(event) => { const at = event.currentTarget; following.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24; }}
          className="max-h-64 select-text overflow-auto whitespace-pre-wrap break-words border-t border-border px-3 py-2 font-mono text-xs leading-5 text-foreground-muted"
        >
          {text}
        </pre>
      )}
    </div>
  );
}

interface SourceCheck {
  valid: boolean;
  version?: string;
  newer: boolean;
  problem?: "no-tools" | "no-packager" | "no-space" | "dev-server";
}

/** Builds and installs Lyceum from a folder with its code. */
export function SourceUpdate({ status }: { status: string }) {
  const { t } = useTranslation();
  const [folder, setFolder] = useLocalStorage<string>("lyceum:source-folder", "");
  const [found, setFound] = useState<SourceCheck | null>(null);
  const building = status === "building";
  const busy = building || status === "authorizing" || status === "installing";

  const look = useCallback(async () => {
    setFound(folder ? await window.api?.updatesSourceCheck?.(folder) ?? null : null);
  }, [folder]);
  useEffect(() => { if (!busy) void look(); }, [look, busy]);

  const pick = async () => {
    const picked = await window.api?.updatesSourcePick?.(folder);
    if (picked) setFolder(picked);
  };
  return (
    <SettingsSection title={t("settings:updates.source.title")}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm text-foreground">
            {t("settings:updates.source.folder")}
            <InfoHint text={t("settings:updates.source.info")} />
          </p>
          {folder && <p className="truncate text-xs text-foreground-subtle" title={folder}>{folder}</p>}
        </div>
        <button type="button" disabled={busy} onClick={() => void pick()} className={BUTTON}>{t(folder ? "settings:updates.source.change" : "settings:updates.source.choose")}</button>
      </div>
      {found && status !== "installed" && (
        <div className="mt-4 flex items-center justify-between gap-4">
          <p className="min-w-0 text-sm text-foreground-muted">
            {!found.valid ? t("settings:updates.source.invalid")
              : found.problem && !busy ? t(`settings:updates.source.problems.${found.problem}`)
                : found.newer ? t("settings:updates.source.newer", { version: found.version ?? "" }) : t("settings:updates.source.same")}
          </p>
          {building ? <button type="button" onClick={() => void window.api?.updatesSourceCancel?.()} className={BUTTON}>{t("settings:updates.source.cancel")}</button>
            : found.valid && (
              <button type="button" disabled={busy} onClick={() => void (found.problem ? look() : window.api?.updatesSourceRun?.(folder))} className={found.newer ? MAIN_BUTTON : BUTTON}>
                {t(found.newer ? "settings:updates.source.update" : "settings:updates.source.again")}
              </button>
            )}
        </div>
      )}
    </SettingsSection>
  );
}
