import { useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { AppWindow, BookOpen, ExternalLink, ListTree, Minus, Palette, Plus, RotateCw, Save, Search, X } from "lucide-react";
import { LIVE_ZOOM } from "../../../../../features/reader-tabs/web/liveProgress";
import { LIVE_THEMES } from "../../../../../features/reader-tabs/web/liveTheme";
import { getCachedArticle } from "../../../../../features/reader-tabs/web/webArticle";
import type { WebViewMode } from "../../../../../features/reader-tabs/web/webMode";
import { useTranslation } from "../../../../../i18n";
import type { DocumentTab } from "../../../../../types/DocumentTab";
import { ToolbarButton } from "../ToolbarButton";
import type { ToolbarAction } from "../toolbarActions";
import { useWebChaptersOpen, useWebTabEntry } from "./liveSupport";

// eslint-disable-next-line react-refresh/only-export-components -- file exports a hook that renders this
function ModeSwitch({ mode, onChange }: { mode: WebViewMode | null; onChange: (mode: WebViewMode) => void }) {
  const { t } = useTranslation();
  const options: Array<{ value: WebViewMode; label: string; hint: string; icon: React.ReactNode }> = [
    { value: "reader", label: t("tabs:web.modes.reader"), hint: t("tabs:web.modes.readerHint"), icon: <BookOpen size={14} /> },
    { value: "live", label: t("tabs:web.modes.live"), hint: t("tabs:web.modes.liveHint"), icon: <AppWindow size={14} /> },
  ];
  return (
    <div role="radiogroup" aria-label={t("tabs:web.modes.label")} className="flex h-8 flex-shrink-0 items-center rounded-md bg-surface-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={mode === option.value}
          title={option.hint}
          disabled={mode === null}
          onClick={() => onChange(option.value)}
          className={[
            "flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-xs transition-colors disabled:opacity-50",
            mode === option.value ? "bg-surface text-foreground shadow-sm" : "text-foreground-muted hover:text-foreground",
          ].join(" ")}
        >
          {option.icon}
          <span className="hidden lg:inline">{option.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Actions of a web tab for the browser toolbar: the mode switch plus pinnable actions. */
export function useWebTabActions(tab: DocumentTab | null): { modeSwitch: ReactNode; actions: ToolbarAction[] } {
  const { t } = useTranslation();
  const entry = useWebTabEntry(tab?.id ?? null);
  const [saving, setSaving] = useState(false);
  const [chaptersOpen, setChaptersOpen] = useWebChaptersOpen();
  if (!tab || !entry) return { modeSwitch: null, actions: [] };
  const url = tab.url ?? "";
  const live = entry.mode === "live" ? entry.live : null;

  const save = async () => {
    const article = getCachedArticle(url);
    if (!article || !window.api?.webSaveArticle) return;
    setSaving(true);
    try {
      const result = await window.api.webSaveArticle({ title: article.title, byline: article.byline, url: article.url, contentHtml: article.contentHtml });
      if (result.success) toast.success(t("tabs:web.saved"));
      else toast.error(t("tabs:web.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const actions: ToolbarAction[] = [];
  if (entry.mode) {
    actions.push({
      id: "web-chapters",
      label: t("tabs:web.chapters.toggle"),
      icon: <ListTree size={15} />,
      active: chaptersOpen,
      onClick: () => setChaptersOpen(!chaptersOpen),
      pinnedByDefault: true,
    });
  }
  if (live) {
    const nextTheme = LIVE_THEMES[(LIVE_THEMES.indexOf(live.theme) + 1) % LIVE_THEMES.length]!;
    const zoomControls = (
      <div className="flex flex-shrink-0 items-center">
        <ToolbarButton label={t("tabs:web.live.zoomOut")} disabled={live.zoom <= LIVE_ZOOM.min} onClick={() => live.controls.setZoom(live.zoom - LIVE_ZOOM.step)}>
          <Minus size={14} />
        </ToolbarButton>
        <button
          type="button"
          title={t("tabs:web.live.zoomReset")}
          aria-label={t("tabs:web.live.zoomReset")}
          onClick={() => live.controls.setZoom(LIVE_ZOOM.default)}
          className="h-8 min-w-[3rem] rounded-md px-1 text-xs tabular-nums text-foreground-muted hover:bg-surface-muted hover:text-foreground"
        >
          {Math.round(live.zoom * 100)}%
        </button>
        <ToolbarButton label={t("tabs:web.live.zoomIn")} disabled={live.zoom >= LIVE_ZOOM.max} onClick={() => live.controls.setZoom(live.zoom + LIVE_ZOOM.step)}>
          <Plus size={14} />
        </ToolbarButton>
      </div>
    );
    actions.push(
      {
        id: "web-reload",
        label: live.loading ? t("tabs:web.live.stop") : t("tabs:web.live.reload"),
        icon: live.loading ? <X size={15} /> : <RotateCw size={15} />,
        onClick: () => (live.loading ? live.controls.stop() : live.controls.reload()),
        pinnedByDefault: true,
      },
      {
        id: "web-zoom",
        label: t("tabs:web.live.zoomReset"),
        icon: <Search size={15} />,
        pinnedByDefault: false,
        inline: zoomControls,
        menuRow: (
          <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-0.5 text-sm text-foreground">
            <span className="flex w-4 flex-shrink-0 justify-center text-foreground-muted"><Search size={15} /></span>
            <span className="flex-1 truncate">{t("tabs:toolbar.zoom")}</span>
            {zoomControls}
          </div>
        ),
      },
      {
        id: "web-theme",
        label: `${t("tabs:web.live.theme")}: ${t(`tabs:web.live.themes.${live.theme}`)}`,
        icon: <Palette size={15} />,
        active: live.theme !== "none",
        onClick: () => live.controls.setTheme(nextTheme),
        pinnedByDefault: false,
      },
    );
  }
  if (entry.mode === "reader") {
    actions.push({ id: "web-save", label: t("tabs:toolbar.saveToLibrary"), icon: <Save size={15} />, disabled: saving, onClick: () => void save(), pinnedByDefault: false });
  }
  actions.push({ id: "web-external", label: t("tabs:toolbar.openInBrowser"), icon: <ExternalLink size={15} />, onClick: () => void window.api?.webOpenExternal(url), pinnedByDefault: false });

  return {
    modeSwitch: entry.liveAvailable ? <ModeSwitch mode={entry.mode} onChange={entry.setMode} /> : null,
    actions,
  };
}
