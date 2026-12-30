import type Database from "better-sqlite3";
import type { DocumentRecord } from "../../src/types/LibraryTypes";
import type { BookState } from "./sqlite-library-book-repository";

const KEPT_BATCHES = 200;

/** Undo of metadata changes, and what is known about each file. */
export function createSqliteMetadataHistory(db: Database.Database) {
  return {
    history: {
      add(batchId: string, before: BookState) {
        const [first] = before.files;
        if (!first) return;
        db.prepare("INSERT INTO metadata_history (batchId, documentId, before) VALUES (?, ?, ?)").run(batchId, first.id, JSON.stringify({ state: before }));
        db.prepare(`DELETE FROM metadata_history WHERE batchId NOT IN (
          SELECT batchId FROM metadata_history GROUP BY batchId ORDER BY MAX(id) DESC LIMIT ${KEPT_BATCHES})`).run();
      },
      take(batchId: string): BookState | null {
        const rows = db.prepare<[string], { before: string }>("SELECT before FROM metadata_history WHERE batchId = ?").all(batchId);
        db.prepare("DELETE FROM metadata_history WHERE batchId = ?").run(batchId);
        return rows.map((row) => (JSON.parse(row.before) as { state?: BookState }).state).find(Boolean) ?? null;
      },
    },
    pending: () => db.prepare<[], DocumentRecord>("SELECT * FROM documents WHERE metadataPending = 1").all(),
    setFileState(id: number, state: { pending?: boolean; embedded?: object }) {
      if (state.pending !== undefined) db.prepare("UPDATE documents SET metadataPending = ? WHERE id = ?").run(state.pending ? 1 : 0, id);
      if (state.embedded) db.prepare("UPDATE documents SET embeddedMetadata = ? WHERE id = ?").run(JSON.stringify(state.embedded), id);
    },
  };
}
