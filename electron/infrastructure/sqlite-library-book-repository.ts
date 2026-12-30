import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  SHARED_BOOK_FIELDS,
  type BookChange, type JoinFailure, type JoinGroup, type JoinResult, type LibraryBookRecord, type SharedBookField,
} from "../../src/core/library/library-books";
import type { DocumentMetadataPatch } from "../../src/core/library/document-metadata";
import type { ReadingStatus } from "../../src/types/LibraryTypes";
import { getTableColumns } from "./sqlite-columns";
import { indexDocument } from "./sqlite-catalog-index";
import type { DocumentSearchIndex } from "./sqlite-document-search-index";
import { filled, mainFile, ORIGINAL_FIELDS, STATUS_ORDER } from "./sqlite-library-books";

/**
 * The only place that joins, separates and changes books. `library_books` has
 * the values of a book; `documents` has, for each file, the value in effect:
 * the one of the book, or its own when the field is in `detachedFields`.
 */

type Row = Record<string, unknown>;
type FileRow = Row & { id: number; fileHash: string; libraryBookId: string };
type BookRow = Row & { id: string };

const BOOK_STATE = ["readingStatus", "completedAt", "rating", "isFavorite"] as const;
const BOOK_COLUMNS = [...SHARED_BOOK_FIELDS, ...BOOK_STATE];
const MEMBERSHIP = ["libraryBookId", "originalMetadata", "originalLogIds", "detachedFields"] as const;
const FILE_COLUMNS = [...BOOK_COLUMNS, ...MEMBERSHIP];
const KEPT_UNDOS = 20;

/** Books as they were before a change. */
export interface BookState {
  books: BookRow[];
  logs: Array<{ libraryBookId: string; logId: string }>;
  files: Row[];
}
export interface BookSave { before: BookState; changed: number[] }
interface Undo { before: BookState; /** Which files each book had when it was done. */ after: Map<string, string>; distinct: Array<[number, number]>; departed: Row[] }

const list = <T,>(json: unknown): T[] => {
  try {
    const value = JSON.parse(String(json ?? "[]")) as unknown;
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
};
const pick = (row: Row, columns: readonly string[]) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null]));
const isShared = (field: string): field is SharedBookField => (SHARED_BOOK_FIELDS as readonly string[]).includes(field);

export function createSqliteLibraryBookRepository(db: Database.Database, searchIndex: Pick<DocumentSearchIndex, "refreshById">) {
  const fileByHash = db.prepare<[string], FileRow>("SELECT * FROM documents WHERE fileHash = ?");
  const fileById = db.prepare<[number], FileRow>("SELECT * FROM documents WHERE id = ?");
  const filesOf = db.prepare<[string], FileRow>("SELECT * FROM documents WHERE libraryBookId = ? ORDER BY id");
  const bookById = db.prepare<[string], BookRow>("SELECT * FROM library_books WHERE id = ?");
  const logsOf = db.prepare<[string], { libraryBookId: string; logId: string }>("SELECT libraryBookId, logId FROM library_book_logs WHERE libraryBookId = ? ORDER BY rowid");
  const addLog = db.prepare("INSERT OR IGNORE INTO library_book_logs (libraryBookId, logId) VALUES (?, ?)");
  const setDistinct = db.prepare("INSERT OR IGNORE INTO library_distinct_files (documentAId, documentBId) VALUES (?, ?)");
  const unsetDistinct = db.prepare("DELETE FROM library_distinct_files WHERE documentAId = ? AND documentBId = ?");
  const dropEmptyBook = db.prepare(`DELETE FROM library_books WHERE id = @id
    AND NOT EXISTS (SELECT 1 FROM documents WHERE libraryBookId = @id) AND NOT EXISTS (SELECT 1 FROM library_departed_files WHERE libraryBookId = @id)`);
  const undos = new Map<string, Undo>();

  /** Writes what differs, and brings the search up to date. Whether anything did. */
  function writeFile(file: FileRow, values: Row): boolean {
    const columns = Object.keys(values).filter((column) => (file[column] ?? null) !== (values[column] ?? null));
    if (columns.length === 0) return false;
    db.prepare(`UPDATE documents SET ${columns.map((column) => `${column} = ?`).join(", ")}, updatedAt = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(...columns.map((column) => values[column] ?? null), file.id);
    Object.assign(file, values);
    if (columns.includes("author") || columns.includes("subject")) indexDocument(db, file.fileHash);
    if (columns.includes("title") || columns.includes("author")) searchIndex.refreshById(file.id);
    return true;
  }

  function insertBook(values: Row, createdAt?: unknown): string {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO library_books (id, ${BOOK_COLUMNS.join(", ")}, createdAt, updatedAt) VALUES (?, ${BOOK_COLUMNS.map(() => "?").join(", ")}, ?, ?)`)
      .run(id, ...BOOK_COLUMNS.map((column) => values[column] ?? (column === "rating" || column === "isFavorite" ? 0 : null)), createdAt ?? now, now);
    return id;
  }
  function writeBook(id: string, values: Row): void {
    const columns = Object.keys(values);
    if (columns.length === 0) return;
    db.prepare(`UPDATE library_books SET ${columns.map((column) => `${column} = ?`).join(", ")}, updatedAt = ? WHERE id = ?`)
      .run(...columns.map((column) => values[column] ?? null), new Date().toISOString(), id);
  }

  /** Gives each file the values of its book. Answers the ones that changed. */
  function settle(bookId: string): number[] {
    const book = bookById.get(bookId);
    if (!book) return [];
    const files = filesOf.all(bookId);
    return files.filter((file) => {
      // Alone, a file has nothing to differ from.
      const own = files.length > 1 ? new Set(list<string>(file.detachedFields)) : new Set<string>();
      const values: Row = pick(book, BOOK_STATE);
      for (const field of SHARED_BOOK_FIELDS) if (!own.has(field)) values[field] = book[field] ?? null;
      if (!filled(values.title)) values.title = file.title;
      return writeFile(file, { ...values, detachedFields: JSON.stringify([...own]) });
    }).map((file) => file.id);
  }

  /** Whether a file says something else than its book, without it being the file's own. */
  function differs(file: Row, book: Row): boolean {
    const own = new Set(list<string>(file.detachedFields));
    return [...SHARED_BOOK_FIELDS, ...BOOK_STATE].some((field) => !own.has(field) && !(field === "title" && !filled(book.title)) && (file[field] ?? "") !== (book[field] ?? ""));
  }

  function stateOf(bookIds: Iterable<string>): BookState {
    const ids = [...new Set(bookIds)];
    return {
      books: ids.flatMap((id) => bookById.get(id) ?? []),
      logs: ids.flatMap((id) => logsOf.all(id)),
      files: ids.flatMap((id) => filesOf.all(id).map((file) => ({ id: file.id, ...pick(file, FILE_COLUMNS) }))),
    };
  }

  function writeState(state: BookState): number[] {
    for (const book of state.books) {
      const columns = Object.keys(book);
      db.prepare(`INSERT INTO library_books (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})
        ON CONFLICT (id) DO UPDATE SET ${columns.map((column) => `${column} = excluded.${column}`).join(", ")}`).run(...columns.map((column) => book[column]));
      db.prepare("DELETE FROM library_book_logs WHERE libraryBookId = ?").run(book.id);
    }
    for (const { libraryBookId, logId } of state.logs) addLog.run(libraryBookId, logId);
    return state.files.flatMap(({ id, ...values }) => {
      const file = fileById.get(Number(id));
      return file && writeFile(file, values) ? [file.id] : [];
    });
  }

  /** An empty text, and not nothing, is what tells that the file has to lose what it says. */
  function markCleared(before: BookState): void {
    for (const old of before.files) {
      const file = fileById.get(Number(old.id));
      const cleared = SHARED_BOOK_FIELDS.filter((field) => field !== "thumbnailPath" && filled(old[field]) && file && file[field] === null);
      if (file && cleared.length > 0) writeFile(file, Object.fromEntries(cleared.map((field) => [field, ""])));
    }
  }

  const membersOf = (bookId: string) => filesOf.all(bookId).map((file) => file.id).join(",");
  function remember(before: BookState, touched: Iterable<string>, distinct: Array<[number, number]>, departed: Row[] = []): string {
    const undoId = randomUUID();
    undos.set(undoId, { before, after: new Map([...new Set(touched)].map((id) => [id, membersOf(id)])), distinct, departed });
    for (const old of [...undos.keys()].slice(0, -KEPT_UNDOS)) undos.delete(old);
    return undoId;
  }

  const pairOf = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);
  /** Every pair of files that are in different books. */
  function pairsOf(files: readonly FileRow[]): Array<[number, number]> {
    return files.flatMap((file, index) => files.slice(index + 1)
      .filter((other) => other.libraryBookId !== file.libraryBookId).map((other) => pairOf(file.id, other.id)));
  }

  function newBookFor(file: FileRow): string {
    const id = insertBook(file, file.createdAt);
    db.prepare("UPDATE documents SET libraryBookId = ? WHERE id = ?").run(id, file.id);
    return id;
  }

  function joinGroup(group: JoinGroup): { bookId: string; before: BookState; distinct: Array<[number, number]>; departed: Row[] } | JoinFailure {
    const asked = [...new Set(group.fileHashes)].map((hash) => fileByHash.get(hash));
    if (asked.some((file) => !file)) return "missing";
    const bookIds = [...new Set(asked.map((file) => file!.libraryBookId))];
    if (bookIds.length < 2) return "single";
    const before = stateOf(bookIds);
    const target = bookIds[0]!;
    const books = bookIds.map((id) => bookById.get(id)!);
    const files = bookIds.flatMap((id) => filesOf.all(id));
    const alone = new Set(bookIds.filter((id) => files.filter((file) => file.libraryBookId === id).length === 1));
    const departed = bookIds.slice(1).flatMap((id) => db.prepare<[string], Row>("SELECT fileHash, libraryBookId FROM library_departed_files WHERE libraryBookId = ?").all(id));

    const values: Row = {};
    for (const field of SHARED_BOOK_FIELDS) values[field] = books.map((book) => book[field]).find(filled) ?? null;
    const status = STATUS_ORDER.find((candidate) => books.some((book) => book.readingStatus === candidate)) ?? null;
    values.readingStatus = status;
    values.completedAt = status === "read" ? books.map((book) => book.completedAt).filter(filled).map(String).sort()[0] ?? null : null;
    values.rating = Math.max(...books.map((book) => Number(book.rating) || 0));
    values.isFavorite = books.some((book) => Number(book.isFavorite) === 1) ? 1 : 0;
    for (const [field, value] of Object.entries(group.patch ?? {})) {
      if ((isShared(field) || field === "rating") && value !== undefined) values[field] = value;
    }
    if (!filled(values.title)) values.title = books[0]!.title;
    if (group.thumbnailPath) values.thumbnailPath = group.thumbnailPath;

    const distinct = pairsOf(files).filter((pair) => unsetDistinct.run(...pair).changes > 0);
    for (const file of files) {
      // What a file was before it was ever joined is what it gets back.
      const original = alone.has(file.libraryBookId)
        ? { originalMetadata: JSON.stringify(pick(file, ORIGINAL_FIELDS)), originalLogIds: JSON.stringify(logsOf.all(file.libraryBookId).map((log) => log.logId)), detachedFields: "[]" }
        : {};
      writeFile(file, { ...original, libraryBookId: target });
    }
    for (const id of bookIds.slice(1)) {
      for (const { logId } of logsOf.all(id)) addLog.run(target, logId);
      db.prepare("UPDATE library_departed_files SET libraryBookId = ? WHERE libraryBookId = ?").run(target, id);
      db.prepare("DELETE FROM library_books WHERE id = ?").run(id);
    }
    writeBook(target, values);
    settle(target);
    return { bookId: target, before, distinct, departed };
  }

  const inTransaction = <T,>(task: () => T): T => db.transaction(task)();

  const books = {
    /** A new file is a book of its own, until it is joined to others. */
    adopt(documentId: number): void {
      const file = fileById.get(documentId);
      if (file && !file.libraryBookId) newBookFor(file);
    },

    /** Puts right what an interrupted or outside change may have left. */
    repair(): void {
      inTransaction(() => {
        for (const file of db.prepare<[], FileRow>("SELECT * FROM documents d WHERE NOT EXISTS (SELECT 1 FROM library_books b WHERE b.id = d.libraryBookId)").all()) newBookFor(file);
        db.prepare(`DELETE FROM library_books WHERE id NOT IN (SELECT libraryBookId FROM documents WHERE libraryBookId IS NOT NULL)
          AND id NOT IN (SELECT libraryBookId FROM library_departed_files)`).run();
        // A book put together by the migration may know more than some of its files.
        for (const id of db.prepare<[], string>("SELECT libraryBookId FROM documents GROUP BY libraryBookId HAVING COUNT(*) > 1").pluck().all()) {
          if (filesOf.all(id).some((file) => differs(file, bookById.get(id)!))) settle(id);
        }
      });
    },

    get(fileHash: string): LibraryBookRecord | undefined {
      const file = fileByHash.get(fileHash);
      const book = file && bookById.get(file.libraryBookId);
      if (!book) return undefined;
      return {
        id: book.id,
        values: { ...pick(book, SHARED_BOOK_FIELDS), rating: Number(book.rating) || 0 },
        detached: Object.fromEntries(filesOf.all(book.id).map((member) => [member.fileHash, list<SharedBookField>(member.detachedFields)])),
      };
    },

    save(changes: readonly BookChange[]): BookSave {
      return inTransaction(() => {
        const files = changes.map((change) => fileByHash.get(change.fileHash));
        const bookIds = new Set(files.flatMap((file) => file?.libraryBookId ?? []));
        const before = stateOf(bookIds);
        const identifiers = new Set<number>();
        for (const [index, { patch, scope, attach = [] }] of changes.entries()) {
          const id = files[index]?.id;
          // Read again: an earlier change may have touched the same file.
          const file = id === undefined ? undefined : fileById.get(id);
          if (!file) continue;
          const several = filesOf.all(file.libraryBookId).length > 1;
          const book = bookById.get(file.libraryBookId)!;
          const own = new Set(list<string>(file.detachedFields));
          const forBook: Row = {};
          const forFile: Row = {};
          for (const [field, value] of Object.entries(patch)) {
            if (value === undefined) continue;
            if (field === "rating") forBook.rating = value;
            else if (field === "identifier") {
              forFile.identifier = value;
              if ((file.identifier ?? "") !== value) identifiers.add(file.id);
            } else if (!isShared(field)) continue;
            else if (several && (scope === "file" || (scope === undefined && own.has(field)))) {
              // The same as the book: there is nothing of its own to keep.
              if (String(book[field] ?? "") === String(value)) own.delete(field);
              else { own.add(field); forFile[field] = value; }
            } else if (String(book[field] ?? "") !== String(value)) forBook[field] = value;
          }
          for (const field of attach) own.delete(field);
          if (forBook.title !== undefined && !filled(forBook.title)) delete forBook.title;
          writeBook(book.id, forBook);
          // The original rows of `before` are compared below, so nothing is lost by writing now.
          writeFile(file, { ...forFile, detachedFields: JSON.stringify([...own]) });
        }
        for (const id of bookIds) settle(id);
        markCleared(before);
        const changed = before.files.filter((old) => {
          const now = fileById.get(Number(old.id));
          return now && (identifiers.has(now.id) || [...SHARED_BOOK_FIELDS, "rating" as const].some((field) => (old[field] ?? "") !== (now[field] ?? "")));
        }).map((old) => Number(old.id));
        return { before, changed };
      });
    },

    /** Takes back a change of metadata. What was joined or separated since stays so. */
    restoreMetadata(state: BookState): number[] {
      return inTransaction(() => {
        const metadata = [...SHARED_BOOK_FIELDS, "rating"];
        const now = stateOf(state.books.map((book) => book.id));
        for (const book of state.books) if (bookById.get(book.id)) writeBook(book.id, pick(book, metadata));
        const changed = state.files.flatMap((old) => {
          const file = fileById.get(Number(old.id));
          if (!file || file.libraryBookId !== old.libraryBookId) return [];
          return writeFile(file, pick(old, [...metadata, "detachedFields"])) ? [file.id] : [];
        });
        markCleared(now);
        return changed;
      });
    },

    /** What a file that was just read says: all of it when it is alone, and what the book lacks otherwise. */
    readFromFile(fileHash: string, patch: DocumentMetadataPatch): void {
      const file = fileByHash.get(fileHash);
      const book = file && bookById.get(file.libraryBookId);
      if (!book) return;
      const alone = filesOf.all(book.id).length === 1;
      const given = alone ? patch : Object.fromEntries(Object.entries(patch).filter(([field]) => field === "identifier" || !filled(book[field])));
      books.save([{ fileHash, patch: given, scope: "book" }]);
    },

    /** The cover drawn from a file: it is the one of the book when this has none, or no other file. */
    setDrawnCover(fileHash: string, thumbnailPath: string): void {
      const file = fileByHash.get(fileHash);
      const book = file && bookById.get(file.libraryBookId);
      if (!file || !book) return;
      if (list<string>(file.detachedFields).includes("thumbnailPath")) writeFile(file, { thumbnailPath });
      else if (!filled(book.thumbnailPath) || filesOf.all(book.id).length === 1) books.setCover(fileHash, thumbnailPath);
    },
    /** The cover the user chose. */
    setCover(fileHash: string, thumbnailPath: string, scope?: "book" | "file"): void {
      const file = fileByHash.get(fileHash);
      if (!file) return;
      inTransaction(() => {
        const own = new Set(list<string>(file.detachedFields));
        const several = filesOf.all(file.libraryBookId).length > 1;
        if (several && (scope === "file" || (scope === undefined && own.has("thumbnailPath")))) {
          own.add("thumbnailPath");
          writeFile(file, { thumbnailPath, detachedFields: JSON.stringify([...own]) });
        } else {
          writeBook(file.libraryBookId, { thumbnailPath });
          settle(file.libraryBookId);
        }
        // Drawn again under the same name, it still has to be noticed.
        db.prepare("UPDATE documents SET updatedAt = CURRENT_TIMESTAMP WHERE id = ?").run(file.id);
      });
    },

    setStatus(fileHash: string, status: ReadingStatus): boolean {
      const file = fileByHash.get(fileHash);
      const book = file && bookById.get(file.libraryBookId);
      if (!book) return false;
      inTransaction(() => {
        writeBook(book.id, { readingStatus: status, completedAt: status === "read" ? book.completedAt ?? file.completedAt ?? new Date().toISOString() : null });
        settle(book.id);
      });
      return true;
    },
    /** Reading may give a status to a book that had none. */
    noticeStatus(fileHash: string): void {
      const file = fileByHash.get(fileHash);
      const book = file && bookById.get(file.libraryBookId);
      if (!book || filled(book.readingStatus) || !filled(file.readingStatus)) return;
      inTransaction(() => {
        writeBook(book.id, pick(file, ["readingStatus", "completedAt"]));
        settle(book.id);
      });
    },
    toggleFavorite(fileHash: string): boolean {
      const file = fileByHash.get(fileHash);
      const book = file && bookById.get(file.libraryBookId);
      if (!book) return false;
      const isFavorite = Number(book.isFavorite) === 1 ? 0 : 1;
      inTransaction(() => {
        writeBook(book.id, { isFavorite });
        settle(book.id);
      });
      return isFavorite === 1;
    },

    /** The readings of this logged book count for the book of the file. */
    linkLog(fileHash: string, logId: string): void {
      const file = fileByHash.get(fileHash);
      if (file?.libraryBookId && logId) addLog.run(file.libraryBookId, logId);
    },

    /** Each group on its own: one that cannot be joined does not stop the others. */
    join(groups: readonly JoinGroup[]): JoinResult {
      const joined: JoinResult["joined"] = [];
      const failed: JoinResult["failed"] = [];
      const before: BookState = { books: [], logs: [], files: [] };
      const distinct: Array<[number, number]> = [];
      const departed: Row[] = [];
      for (const [index, group] of groups.entries()) {
        try {
          const result = inTransaction(() => joinGroup(group));
          if (typeof result === "string") {
            failed.push({ index, reason: result });
            continue;
          }
          before.books.push(...result.before.books);
          before.logs.push(...result.before.logs);
          before.files.push(...result.before.files);
          distinct.push(...result.distinct);
          departed.push(...result.departed);
          joined.push({ libraryBookId: result.bookId, fileHashes: filesOf.all(result.bookId).map((file) => file.fileHash) });
        } catch (error) {
          console.error("[Books] A group was not joined:", error);
          failed.push({ index, reason: "failed" });
        }
      }
      return { undoId: joined.length > 0 ? remember(before, joined.map((book) => book.libraryBookId), distinct, departed) : null, joined, failed };
    },

    /** Each file becomes a book of its own again, as it was before it was joined. */
    separate(fileHashes: readonly string[]): { undoId: string | null; count: number } {
      return inTransaction(() => {
        const byBook = new Map<string, FileRow[]>();
        for (const hash of new Set(fileHashes)) {
          const file = fileByHash.get(hash);
          if (file) byBook.set(file.libraryBookId, [...(byBook.get(file.libraryBookId) ?? []), file]);
        }
        for (const id of byBook.keys()) if (filesOf.all(id).length < 2) byBook.delete(id);
        if (byBook.size === 0) return { undoId: null, count: 0 };
        const before = stateOf(byBook.keys());
        const touched = new Set(byBook.keys());
        const distinct: Array<[number, number]> = [];
        let count = 0;
        for (const [bookId, chosen] of byBook) {
          const all = filesOf.all(bookId);
          const book = bookById.get(bookId)!;
          // All of them: the book itself stays with the main one, and so do readings that came from no file.
          const staying = chosen.length === all.length ? mainFile(all) : null;
          for (const file of all.filter((member) => chosen.some((other) => other.id === member.id))) {
            count += 1;
            let original: Row = {};
            try { original = JSON.parse(String(file.originalMetadata ?? "{}")) as Row; } catch { /* As it is now. */ }
            const values = { ...pick(file, ORIGINAL_FIELDS), ...pick(original, Object.keys(original).filter((key) => (ORIGINAL_FIELDS as readonly string[]).includes(key))) };
            if (!filled(values.title)) values.title = String(file.title);
            const logs = list<string>(file.originalLogIds);
            if (file.id === staying?.id) {
              writeBook(bookId, pick(values, SHARED_BOOK_FIELDS));
              writeFile(file, { ...values, detachedFields: "[]" });
              continue;
            }
            const id = insertBook({ ...values, ...pick(book, BOOK_STATE) }, file.createdAt);
            touched.add(id);
            for (const logId of logs) addLog.run(id, logId);
            writeFile(file, { ...values, libraryBookId: id, detachedFields: "[]" });
          }
          const left = filesOf.all(bookId);
          const kept = new Set(left.flatMap((file) => list<string>(file.originalLogIds)));
          for (const logId of new Set(chosen.filter((file) => file.id !== staying?.id).flatMap((file) => list<string>(file.originalLogIds)))) {
            if (!kept.has(logId)) db.prepare("DELETE FROM library_book_logs WHERE libraryBookId = ? AND logId = ?").run(bookId, logId);
          }
          settle(bookId);
          for (const pair of pairsOf(all.map((file) => fileById.get(file.id)!))) {
            if (setDistinct.run(...pair).changes > 0) distinct.push(pair);
          }
        }
        return { undoId: remember(before, touched, distinct.map(([a, b]) => [-a, -b])), count };
      });
    },

    /** Takes back a join or a separation. Not when those books changed files since. */
    undo(undoId: string): boolean {
      const undo = undos.get(undoId);
      if (!undo) return false;
      undos.delete(undoId);
      return inTransaction(() => {
        for (const [bookId, members] of undo.after) if (membersOf(bookId) !== members) return false;
        writeState(undo.before);
        for (const { fileHash, libraryBookId } of undo.departed) db.prepare("UPDATE library_departed_files SET libraryBookId = ? WHERE fileHash = ?").run(libraryBookId, fileHash);
        // Negative: the separation made the pair, and joining again removes it.
        for (const [a, b] of undo.distinct) {
          if (a < 0) unsetDistinct.run(-a, -b);
          else setDistinct.run(a, b);
        }
        for (const id of undo.after.keys()) dropEmptyBook.run({ id });
        return true;
      });
    },

    /** Groups of files that are not the same book. */
    setDistinct(groups: readonly string[][], distinct: boolean): void {
      inTransaction(() => {
        for (const group of groups) {
          for (const pair of pairsOf(group.flatMap((hash) => fileByHash.get(hash) ?? []))) (distinct ? setDistinct : unsetDistinct).run(...pair);
        }
      });
    },
    distinctPairs: () => db.prepare<[], { documentAId: number; documentBId: number }>("SELECT documentAId, documentBId FROM library_distinct_files").all()
      .map(({ documentAId, documentBId }): [number, number] => [documentAId, documentBId]),

    /** Forgets a file, but not its book: should it come back, it goes to its place with what it had. */
    depart(fileHash: string): boolean {
      const file = fileByHash.get(fileHash);
      if (!file) return false;
      inTransaction(() => {
        const categories = db.prepare("SELECT categoryId FROM document_categories WHERE documentId = ?").pluck().all(file.id);
        db.prepare("INSERT OR REPLACE INTO library_departed_files (fileHash, libraryBookId, snapshot, leftAt) VALUES (?, ?, ?, ?)")
          .run(fileHash, file.libraryBookId, JSON.stringify({ file, categories }), new Date().toISOString());
        db.prepare("DELETE FROM documents_fts WHERE documentId = ?").run(file.id);
        db.prepare("DELETE FROM documents WHERE id = ?").run(file.id);
        settle(file.libraryBookId);
      });
      return true;
    },
    /** `place`: where the file is now. Its id, or nothing when it was never here. */
    comeBack(fileHash: string, place: Row): number | undefined {
      const departed = db.prepare<[string], { libraryBookId: string; snapshot: string }>("SELECT libraryBookId, snapshot FROM library_departed_files WHERE fileHash = ?").get(fileHash);
      if (!departed) return undefined;
      return inTransaction(() => {
        const { file, categories } = JSON.parse(departed.snapshot) as { file: FileRow; categories: number[] };
        const values: Row = { ...file, ...place, libraryBookId: departed.libraryBookId };
        const columns = getTableColumns(db, "documents").filter((column) => column in values);
        const taken = Boolean(fileById.get(file.id));
        const written = taken ? columns.filter((column) => column !== "id") : columns;
        const id = Number(db.prepare(`INSERT INTO documents (${written.join(", ")}) VALUES (${written.map(() => "?").join(", ")})`)
          .run(...written.map((column) => values[column] ?? null)).lastInsertRowid);
        for (const categoryId of categories) {
          db.prepare("INSERT OR IGNORE INTO document_categories (documentId, categoryId) SELECT ?, id FROM categories WHERE id = ?").run(id, categoryId);
        }
        db.prepare("DELETE FROM library_departed_files WHERE fileHash = ?").run(fileHash);
        settle(departed.libraryBookId);
        indexDocument(db, fileHash);
        searchIndex.refreshById(id);
        return id;
      });
    },

    /** Covers that no file shows now, but one may show again. */
    storedCovers(): string[] {
      const originals = db.prepare("SELECT originalMetadata FROM documents WHERE originalMetadata IS NOT NULL").pluck().all() as string[];
      const departed = db.prepare("SELECT snapshot FROM library_departed_files").pluck().all() as string[];
      const covers = db.prepare("SELECT thumbnailPath FROM library_books WHERE thumbnailPath IS NOT NULL").pluck().all() as string[];
      const read = (json: string): Row => { try { return JSON.parse(json) as Row; } catch { return {}; } };
      for (const original of originals) covers.push(String(read(original).thumbnailPath ?? ""));
      for (const snapshot of departed) {
        const file = (read(snapshot).file ?? {}) as Row;
        covers.push(String(file.thumbnailPath ?? ""), String(read(String(file.originalMetadata ?? "{}")).thumbnailPath ?? ""));
      }
      return [...new Set(covers.filter(Boolean))];
    },
  };
  return books;
}

export type LibraryBookRepository = ReturnType<typeof createSqliteLibraryBookRepository>;
