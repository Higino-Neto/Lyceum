import { Check } from "lucide-react";
import { useMemo } from "react";
import type { BookWord } from "../../features/kindle/useKindleMarks";
import { useTranslation } from "../../i18n";

/** The sentence with the word in it standing out. */
function Sentence({ text, word }: { text: string; word: string }) {
  const at = text.toLocaleLowerCase().indexOf(word.toLocaleLowerCase());
  if (at < 0) return <>{text}</>;
  return <>{text.slice(0, at)}<strong className="font-semibold text-foreground">{text.slice(at, at + word.length)}</strong>{text.slice(at + word.length)}</>;
}

/** The words looked up in each book, with the sentence where they were met. */
export default function BookWords({ words, query, titleOf, onKnown, onOpenBook }: {
  words: BookWord[];
  query: string;
  titleOf: (word: BookWord) => string;
  onKnown: (word: BookWord) => void;
  /** Without it, the words are of one book and need no title. */
  onOpenBook?: (key: string) => void;
}) {
  const { t } = useTranslation();
  const books = useMemo(() => {
    const sought = query.trim().toLocaleLowerCase();
    const found = new Map<string, { title: string; words: BookWord[] }>();
    for (const word of words) {
      const title = titleOf(word);
      if (sought && ![word.word, word.sentence, title].some((text) => text.toLocaleLowerCase().includes(sought))) continue;
      const book = found.get(word.bookKey);
      if (book) book.words.push(word);
      else found.set(word.bookKey, { title, words: [word] });
    }
    return [...found].sort(([, a], [, b]) => a.title.localeCompare(b.title));
  }, [query, titleOf, words]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-border/60 px-6 pb-12 pt-4 sm:px-10">
      {books.map(([key, book]) => (
        <section key={key} className="mb-8" aria-label={book.title}>
          {onOpenBook && (
            <button type="button" onClick={() => onOpenBook(key)} className="mb-2 flex max-w-full items-baseline gap-2 text-left text-sm font-semibold text-foreground hover:text-primary">
              <span className="truncate">{book.title}</span>
              <span className="text-xs font-normal tabular-nums text-foreground-subtle">{book.words.length}</span>
            </button>
          )}
          <ul className="divide-y divide-border/60">
            {book.words.map((word) => {
              const known = word.state === "known";
              const label = known ? t("notes:page.known") : t("notes:page.markKnown");
              return (
                <li key={word.id} className="flex items-start gap-4 py-2.5">
                  <span className={`w-36 shrink-0 truncate text-sm font-medium ${known ? "text-foreground-subtle" : "text-foreground"}`} title={word.word}>{word.word}</span>
                  <p lang={word.language} className="min-w-0 flex-1 text-sm leading-6 text-foreground-muted"><Sentence text={word.sentence} word={word.word} /></p>
                  {word.language !== "und" && (
                    <button
                      type="button"
                      aria-pressed={known}
                      aria-label={label}
                      title={label}
                      onClick={() => onKnown(word)}
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${known ? "border-success bg-success-muted text-success" : "border-border text-foreground-subtle hover:border-border-strong hover:text-foreground"}`}
                    >
                      <Check size={14} aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
