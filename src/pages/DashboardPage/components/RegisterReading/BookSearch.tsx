import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../../../lib/supabase";
import { isSameBook } from "../../../../features/reading-log/externalBooks";
import { useTranslation } from "../../../../i18n";

export interface Book {
  id: string;
  title: string;
  author: string | null;
  thumbnail_url: string | null;
  total_pages?: number | null;
  category_id?: string | null;
}

export interface LocalBook {
  id: string;
  title: string;
  fileHash: string;
  thumbnailPath: string | null;
  numPages: number;
  /** Already belongs to a logged book or format group. */
  linked: boolean;
  /** The logged book this file is, when there is one. */
  logged: Book | null;
}

interface BookSearchProps {
  value: string;
  onChange: (value: string) => void;
  onBookSelect: (
    book: Book | LocalBook | null,
    categoryId?: string | null,
  ) => void;
}

export default function BookSearch({ value, onChange, onBookSelect }: BookSearchProps) {
  const { t } = useTranslation();
  const [results, setResults] = useState<(Book | LocalBook)[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [inputValue, setInputValue] = useState(value);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setShowResults(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const searchBooks = useCallback(async (query: string) => {
    if (!query || query.length < 2) {
      setResults([]);
      setShowResults(false);
      return;
    }

    const [supabaseResults, localResults] = await Promise.all([
      supabase
        .from("books")
        .select("id, title, author, thumbnail_url, category_id, total_pages, isbn")
        .ilike("title", `%${query}%`)
        .limit(8),
      window.api?.searchLocalBooks 
        ? window.api.searchLocalBooks(query).catch(() => []) 
        : Promise.resolve([]),
    ]);

    // Files of the library come first; a logged book that is one of them is not listed twice.
    const logged = (supabaseResults.data ?? []) as Book[];
    const taken = new Set<string>();
    const localBooks = (localResults ?? []).map((doc): LocalBook => {
      const match = logged.find((book) => isSameBook(book, doc)) ?? null;
      if (match) taken.add(match.id);
      return {
        id: doc.fileHash || `local-${doc.id}`,
        title: doc.title,
        fileHash: doc.fileHash,
        thumbnailPath: doc.thumbnailPath,
        numPages: doc.numPages,
        linked: Boolean(doc.logIds?.length),
        logged: match,
      };
    });
    const combinedResults: (Book | LocalBook)[] = [...localBooks, ...logged.filter((book) => !taken.has(book.id))];

    if (combinedResults.length > 0) {
      setResults(combinedResults);
      setShowResults(true);
    } else {
      setResults([]);
      setShowResults(false);
    }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setInputValue(newValue);
    onChange(newValue);
    onBookSelect(null);
    searchBooks(newValue);
  };

  const handleSelect = (book: Book | LocalBook) => {
    const categoryId = ("fileHash" in book ? book.logged?.category_id : book.category_id) ?? null;
    onBookSelect(book, categoryId);
    setInputValue(book.title);
    setShowResults(false);
  };

  const handleBlur = () => {
    setTimeout(() => {
      if (inputValue !== value) {
        onChange(inputValue);
      }
    }, 100);
  };

  const isLocalBook = (book: Book | LocalBook): book is LocalBook => {
    return "fileHash" in book;
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <input
        type="text"
        value={inputValue}
        onChange={handleChange}
        onBlur={handleBlur}
        onFocus={() => results.length > 0 && setShowResults(true)}
        placeholder={t("reading:bookSearch.placeholder")}
        className="h-9 w-full rounded-md border border-border bg-surface px-2.5 text-sm text-foreground placeholder:text-input-placeholder transition-colors hover:border-border-strong focus:border-primary focus:outline-none focus:ring-0"
      />

      {showResults && results.length > 0 && (
        <div className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-border-strong bg-surface shadow-xl">
          {results.map((book) => (
            <button
              key={book.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelect(book);
              }}
              className="w-full flex items-center gap-2 p-2 hover:bg-border-strong transition text-left"
            >
              <div className="min-w-0">
                <div className="text-sm text-foreground truncate">
                  {book.title}
                </div>
                {"author" in book && book.author && (
                  <div className="text-xs text-foreground-muted truncate">
                    {book.author}
                  </div>
                )}
                {isLocalBook(book) ? (
                  <div className="text-xs text-primary truncate">
                    {t("reading:bookSearch.local")}
                  </div>
                ) : (
                  <div className="text-xs text-primary truncate">
                    {t("reading:bookSearch.external")}
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
