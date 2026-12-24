import { useEffect, useRef, useState } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, WholeWord, X } from "lucide-react";
import { useTranslation } from "../../../../../i18n";
import { ToolbarButton } from "../../browser/ToolbarButton";
import type { FindRequest, FindState } from "../pdfBridgeProtocol";

const SEARCH_DELAY_MS = 180;

interface FindBarProps {
  state: FindState | null;
  focusRequest: number;
  onFind: (request: FindRequest) => void;
  onClose: () => void;
}

/** Search in the book, over the page and out of the way of the text. */
export function FindBar({ state, focusRequest, onFind, onClose }: FindBarProps) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const find = useRef(onFind);
  find.current = onFind;
  const searched = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    if (!query && !searched.current) return;
    const timer = window.setTimeout(() => {
      searched.current = true;
      find.current({ query, matchCase, wholeWord });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [matchCase, query, wholeWord]);

  const step = (direction: "next" | "previous") => {
    if (query) onFind({ query, matchCase, wholeWord, step: direction });
  };
  const missing = query !== "" && state?.status === "missing";
  const total = state?.total ?? 0;

  return (
    <div
      role="search"
      className="absolute right-2 top-[calc(100%+6px)] z-[60] flex max-w-[calc(100%-16px)] items-center gap-0.5 rounded-lg border border-border-strong bg-surface p-1 shadow-2xl"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      <input
        ref={input}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") step(event.shiftKey ? "previous" : "next");
        }}
        placeholder={t("pdf:bar.find")}
        aria-label={t("pdf:bar.find")}
        aria-invalid={missing || undefined}
        spellCheck={false}
        className={`h-8 w-52 min-w-0 rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-input-placeholder ${missing ? "text-destructive" : "text-foreground"}`}
      />
      <output className="min-w-10 px-1 text-right text-xs tabular-nums text-foreground-subtle" aria-live="polite">
        {query && (missing ? "0" : total > 0 ? `${state!.current.toLocaleString(i18n.language)}/${total.toLocaleString(i18n.language)}` : "")}
      </output>
      <ToolbarButton label={`${t("pdf:bar.findPrevious")} (Shift+Enter)`} disabled={!query || missing} onClick={() => step("previous")}><ChevronUp size={16} /></ToolbarButton>
      <ToolbarButton label={`${t("pdf:bar.findNext")} (Enter)`} disabled={!query || missing} onClick={() => step("next")}><ChevronDown size={16} /></ToolbarButton>
      <ToolbarButton label={t("pdf:bar.matchCase")} active={matchCase} onClick={() => setMatchCase((value) => !value)}><CaseSensitive size={16} /></ToolbarButton>
      <ToolbarButton label={t("pdf:bar.wholeWord")} active={wholeWord} onClick={() => setWholeWord((value) => !value)}><WholeWord size={16} /></ToolbarButton>
      <ToolbarButton label={`${t("pdf:bar.findClose")} (Esc)`} onClick={onClose}><X size={16} /></ToolbarButton>
    </div>
  );
}
