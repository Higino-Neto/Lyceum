import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Check, Copy, Pencil, Undo2, X } from "lucide-react";
import type { WordBrief } from "../../../core/dictionary-packs/brief";
import { formIn, type VocabularyWord, type WordLookup } from "../../../features/kindle/vocabulary";
import { useTranslation } from "../../../i18n";
import { ROW } from "./wordSizes";

interface OpenWordProps {
  word: VocabularyWord;
  brief: WordBrief | null;
  languageName: string;
  titleOf: (lookup: WordLookup) => string;
  place: { column: number; row: number; span: number; gap: number };
  onMaster: () => void;
  onCopy: () => void;
  onTranslate: (text: string) => void;
  onClose: () => void;
}

/** A word grown in its place: what it means and every sentence it was met in. */
export function OpenWord({ word, brief, languageName, titleOf, place, onMaster, onCopy, onTranslate, onClose }: OpenWordProps) {
  const { t, i18n } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [editing, setEditing] = useState(false);
  const partOfSpeech = (pos: string) => (i18n.exists(`notes:words.pos.${pos}`) ? t(`notes:words.pos.${pos}` as "notes:words.pos.noun") : "");
  const meanings = word.translation ? [word.translation] : brief?.meanings ?? [];
  const meaning = meanings.join(brief?.language === i18n.language.split("-")[0] && brief.english.length > 0 ? ", " : "; ");

  // As many rows of the wall as the sentences ask for.
  useLayoutEffect(() => {
    const [root, inner] = [rootRef.current, innerRef.current];
    if (!root || !inner) return;
    const fit = () => { root.style.gridRowEnd = `span ${Math.max(2, Math.ceil((inner.offsetHeight + place.gap) / (ROW + place.gap)))}`; };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [place.gap]);

  const style: CSSProperties = { gridColumn: `${place.column + 1} / span ${place.span}`, gridRowStart: place.row + 1 };
  return (
    <div ref={rootRef} data-note={word.id} data-open="" role="group" aria-label={word.label} style={style} className="open-word" data-often={word.lookups.length >= 3 || undefined}>
      <div ref={innerRef} className="px-7 pb-6 pt-5 max-[900px]:px-5">
        <div className="flex items-start gap-1">
          <h2 lang={word.language} className="min-w-0 flex-1 font-[family-name:var(--book-serif)] text-[30px] font-semibold leading-tight [overflow-wrap:anywhere]">{brief?.word ?? word.label}</h2>
          <button type="button" onClick={onCopy} title={t("notes:words.copy")} aria-label={t("notes:words.copy")} className="note-button"><Copy size={17} /></button>
          <button type="button" onClick={onClose} title={`${t("notes:wall.close")} (Esc)`} aria-label={t("notes:wall.close")} className="note-button -mr-2"><X size={19} /></button>
        </div>
        <p className="mt-0.5 text-[13.5px] opacity-80">
          {[brief?.ipa, brief?.pos && partOfSpeech(brief.pos), languageName].filter(Boolean).join(" · ")}
        </p>

        {editing ? (
          <input
            autoFocus
            defaultValue={word.translation ?? meaning}
            maxLength={500}
            aria-label={t("notes:words.translation")}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.preventDefault();
              if (event.key === "Enter") onTranslate(event.currentTarget.value === meaning && !word.translation ? "" : event.currentTarget.value);
              setEditing(false);
            }}
            onBlur={(event) => {
              const text = event.currentTarget.value;
              if (text !== meaning) onTranslate(text);
              setEditing(false);
            }}
            className="mt-3 w-full rounded-md bg-black/20 px-2.5 py-1.5 text-[19px] font-semibold outline-none ring-2 ring-current"
          />
        ) : (
          <div className="mt-3 flex items-start gap-1">
            <p className="min-w-0 text-[19px] font-semibold leading-snug [overflow-wrap:anywhere]">{meaning || <span className="font-normal opacity-70">{t("notes:words.noMeaning")}</span>}</p>
            <button type="button" onClick={() => setEditing(true)} title={t("notes:words.correct")} aria-label={t("notes:words.correct")} className="note-button -mt-1.5 opacity-70 hover:opacity-100"><Pencil size={15} /></button>
          </div>
        )}
        {brief && brief.english.length > 0 && <p lang="en" className="mt-1 text-sm leading-relaxed opacity-80">{brief.english.join("; ")}</p>}

        <button type="button" onClick={onMaster} className="note-read mt-4">
          {word.mastered ? <Undo2 size={17} aria-hidden /> : <Check size={17} aria-hidden />}
          {word.mastered ? t("notes:words.learnAgain") : t("notes:words.master")}
        </button>

        <ul className="mt-5 flex flex-col gap-4 border-t border-[var(--paper-line)] pt-5">
          {word.lookups.map((lookup) => (
            <li key={lookup.id}>
              {lookup.sentence && <p lang={word.language} className="font-[family-name:var(--book-serif)] text-[17px] leading-relaxed [overflow-wrap:anywhere]"><Sentence text={lookup.sentence} form={lookup.form} /></p>}
              <p className="mt-0.5 text-[13px] opacity-75">{[titleOf(lookup), dayOf(lookup.at, i18n.language)].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function dayOf(at: string, language: string) {
  const date = new Date(at);
  return date.getFullYear() < 2000 ? "" : date.toLocaleDateString(language, { day: "numeric", month: "long", year: "numeric" });
}

export function Sentence({ text, form }: { text: string; form: string }) {
  const found = formIn(text, form);
  if (!found) return <>{text}</>;
  return <>{text.slice(0, found[0])}<strong className="font-bold underline decoration-2 underline-offset-4">{text.slice(...found)}</strong>{text.slice(found[1])}</>;
}
