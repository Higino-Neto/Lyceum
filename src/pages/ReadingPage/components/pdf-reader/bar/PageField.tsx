import { useEffect, useRef, useState } from "react";
import { FileQuestion, Loader2 } from "lucide-react";
import { useTranslation } from "../../../../../i18n";
import type { PagePreview, ViewerBarState } from "../pdfBridgeProtocol";

const PREVIEW_DELAY_MS = 90;

interface PageFieldProps {
  bar: ViewerBarState;
  preview: PagePreview | null;
  /** Changes to put the caret in the field (Ctrl+Alt+G). */
  focusRequest: number;
  chapterForPage: (page: number) => string | null;
  /** Asks for a drawing of the page that goes by this text; returns its id. */
  requestPreview: (text: string) => number;
  onGo: (text: string) => void;
}

/**
 * The page being read, which is also the way to another: type a page, look at
 * it in the card below, and press Enter (or click the card) to go there.
 */
export function PageField({ bar, preview, focusRequest, chapterForPage, requestPreview, onGo }: PageFieldProps) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  const input = useRef<HTMLInputElement | null>(null);
  const request = useRef(requestPreview);
  request.current = requestPreview;

  const current = bar.label ?? String(bar.page);
  const text = typed?.trim() ?? "";
  const looking = text !== "" && text !== current;
  const answer = looking && asked > 0 && preview?.id === asked ? preview : null;
  const missing = answer !== null && answer.page === null;

  useEffect(() => {
    if (!looking) return;
    setAsked(0);
    const timer = window.setTimeout(() => setAsked(request.current(text)), PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [looking, text]);

  useEffect(() => {
    if (focusRequest > 0) input.current?.focus();
  }, [focusRequest]);

  const leave = () => {
    setTyped(null);
    setAsked(0);
  };
  const go = () => {
    if (missing) {
      input.current?.select();
      return;
    }
    if (looking) onGo(text);
    leave();
    input.current?.blur();
  };
  const step = (by: 1 | -1) => {
    const from = answer?.page ?? (/^\d+$/.test(text) && !bar.label ? Number(text) : bar.page);
    setTyped(String(Math.max(1, Math.min(bar.total, from + by))));
  };

  const total = bar.total.toLocaleString(i18n.language);
  const shown = typed ?? current;
  const chapter = answer?.page ? chapterForPage(answer.page) : null;

  return (
    <div className="relative flex flex-shrink-0 items-center gap-2 text-[13px] text-foreground-muted">
      <input
        ref={input}
        value={shown}
        onChange={(event) => setTyped(event.target.value)}
        onFocus={(event) => {
          setTyped(current);
          event.currentTarget.select();
        }}
        onMouseDown={(event) => {
          // The first click selects the page, so typing replaces it; the next ones place the caret.
          if (document.activeElement === event.currentTarget) return;
          event.preventDefault();
          event.currentTarget.focus();
        }}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === "Enter") go();
          else if (event.key === "Escape") {
            event.stopPropagation();
            leave();
            event.currentTarget.blur();
          } else if (!bar.label && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            step(event.key === "ArrowUp" ? 1 : -1);
          }
        }}
        aria-label={t("pdf:bar.page")}
        aria-invalid={missing || undefined}
        title={t("pdf:bar.page")}
        autoComplete="off"
        spellCheck={false}
        className={`h-7 rounded-md border bg-surface-muted px-2 text-center tabular-nums text-foreground outline-none transition-colors hover:border-border-strong focus:border-focus-ring ${missing ? "border-destructive focus:border-destructive" : "border-transparent"}`}
        style={{ width: `calc(${Math.max(2, Math.min(9, shown.length))}ch + 20px)` }}
      />
      <span className="whitespace-nowrap tabular-nums">
        {bar.label && bar.label !== String(bar.page)
          ? t("pdf:bar.pageOf", { page: bar.page.toLocaleString(i18n.language), total })
          : t("pdf:bar.of", { total })}
      </span>

      {looking && (
        <button
          type="button"
          tabIndex={-1}
          // Before the field loses focus, which closes the card.
          onMouseDown={(event) => {
            event.preventDefault();
            go();
          }}
          className="absolute left-0 top-9 z-[70] w-[200px] rounded-lg border border-border-strong bg-surface p-2 text-left shadow-2xl"
          aria-label={answer?.page ? t("pdf:bookEdge.previewPage", { page: answer.label ?? answer.page }) : t("pdf:bar.page")}
        >
          <span className="flex min-h-[230px] items-center justify-center overflow-hidden rounded bg-background text-foreground-subtle">
            {missing ? <FileQuestion size={26} />
              : answer?.image ? <img src={answer.image} alt="" className="block w-full" />
                : <Loader2 size={18} className="animate-spin" />}
          </span>
          <span className="mt-1.5 flex items-baseline gap-2 px-0.5 text-xs">
            <span className="flex-shrink-0 font-semibold tabular-nums text-foreground">
              {missing ? t("pdf:bar.noPage") : t("pdf:bookEdge.pageShort", { page: answer?.label ?? answer?.page ?? text })}
            </span>
            {chapter && <span className="truncate text-foreground-subtle">{chapter}</span>}
          </span>
        </button>
      )}
    </div>
  );
}
