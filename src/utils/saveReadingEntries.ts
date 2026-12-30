import { createReadingEntry, getOrCreateBook, updateBook } from "../api/database";
import { translate } from "../i18n";

interface ReadingEntry {
  id: string;
  bookTitle: string;
  bookId?: string | null;
  numPages: string;
  category_id: string;
  readingTime: string;
  date: string;
  /** Pages of the whole book; saved with the book when it differs from `savedTotal`. */
  totalPages?: string;
  savedTotal?: number | null;
  /** Library file to link to the book, when it has no link yet. */
  fileHash?: string | null;
}

export default async function saveReadingEntries(entries: ReadingEntry[]) {
  try {
    const uniqueBooks = [...new Set(entries.map((e) => e.bookTitle))];
    const bookCategoryMap = new Map<string, string>();
    entries.forEach((entry) => {
      if (entry.category_id && !bookCategoryMap.has(entry.bookTitle)) {
        bookCategoryMap.set(entry.bookTitle, entry.category_id);
      }
    });

    const bookIdMap = new Map<string, string | null>();
    
    for (const title of uniqueBooks) {
      const categoryId = bookCategoryMap.get(title) || null;
      
      const entriesWithThisTitle = entries.filter(e => e.bookTitle === title);
      const existingBookId = entriesWithThisTitle.find(e => e.bookId)?.bookId;
      
      if (existingBookId && existingBookId.startsWith('local-')) {
        bookIdMap.set(title, null);
        continue;
      }
      
      if (existingBookId && !existingBookId.startsWith('local-') && existingBookId.length === 36) {
        bookIdMap.set(title, existingBookId);
        await saveBookDetails(existingBookId, entriesWithThisTitle);
        continue;
      }
      
      const fileHash = existingBookId;
      
      try {
        let bookId: string;
        
        if (fileHash && window.api) {
          bookId = await getOrCreateBook(title, undefined, undefined, undefined, undefined, undefined, undefined, undefined, categoryId || undefined);
          
          try {
            const doc = await window.api.getDocumentByTitle(title);
            if (doc && !doc.logIds?.length) {
              await window.api.linkReadingLog(doc.fileHash, bookId);
            }
          } catch (linkErr) {
            console.warn(`Could not link document to book "${title}":`, linkErr);
          }
        } else {
          bookId = await getOrCreateBook(title, undefined, undefined, undefined, undefined, undefined, undefined, undefined, categoryId || undefined);
        }
        
        bookIdMap.set(title, bookId);
        await saveBookDetails(bookId, entriesWithThisTitle);
      } catch (err) {
        console.error(`Error creating book "${title}":`, err);
        throw new Error(
          translate("reading:errors.createBookFailed", {
            title,
            reason: err instanceof Error ? err.message : translate("reading:errors.unknown"),
          }),
          { cause: err },
        );
      }
    }

    for (const entry of entries) {
      const bookId = bookIdMap.get(entry.bookTitle);
      try {
        await createReadingEntry(
          entry.bookTitle,
          Number(entry.numPages),
          entry.date,
          Number(entry.readingTime),
          entry.category_id,
          bookId
        );
      } catch (err) {
        console.error(`Error creating reading entry for "${entry.bookTitle}":`, err);
        throw new Error(
          translate("reading:errors.createEntryFailed", {
            title: entry.bookTitle,
            reason: err instanceof Error ? err.message : translate("reading:errors.unknown"),
          }),
          { cause: err },
        );
      }
    }
  } catch (err) {
    console.error("saveReadingEntries error:", err);
    throw err;
  }
}

/** Page total and library link of the book. The reading itself matters more, so a failure here never blocks it. */
async function saveBookDetails(bookId: string, entries: ReadingEntry[]) {
  try {
    const typed = entries.find((entry) => Number(entry.totalPages) > 0);
    const total = Math.min(32_000, Math.round(Number(typed?.totalPages)));
    if (typed && total !== typed.savedTotal) await updateBook(bookId, { total_pages: total });
    const fileHash = entries.find((entry) => entry.fileHash)?.fileHash;
    if (fileHash && window.api) await window.api.linkReadingLog(fileHash, bookId);
  } catch (error) {
    console.warn("Could not save the book details:", error);
  }
}
