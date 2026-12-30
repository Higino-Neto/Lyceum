import type Database from "better-sqlite3";
import type { DocumentMetadataRepository } from "../../src/core/library/document-metadata";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import type { LibraryBookRepository } from "./sqlite-library-book-repository";

/** Metadata of a document, which belongs to its book. */
export function createSqliteDocumentMetadataRepository(
  db: Database.Database,
  books: Pick<LibraryBookRepository, "save" | "toggleFavorite">,
): DocumentMetadataRepository {
  return {
    toggleFavorite: (fileHash) => books.toggleFavorite(fileHash),
    updateRating(fileHash, rating) {
      books.save([{ fileHash, patch: { rating } }]);
    },
    updateNotes(fileHash, notes) {
      db.prepare("UPDATE documents SET notes = ?, updatedAt = CURRENT_TIMESTAMP WHERE fileHash = ?")
        .run(notes, fileHash);
    },
    /** What another program changed in a file: the other files of the same book stay as they are. */
    updateMetadata(fileHash, patch) {
      books.save([{ fileHash, patch, scope: "file" }]);
    },
    updateTitle(fileHash, title) {
      books.save([{ fileHash, patch: { title } }]);
    },
    updateAuthor(fileHash, author) {
      books.save([{ fileHash, patch: { author: author ?? "" } }]);
    },
    getFavorites() {
      return db.prepare<[], DocumentRecord>("SELECT * FROM documents WHERE isFavorite = 1").all();
    },
  };
}
