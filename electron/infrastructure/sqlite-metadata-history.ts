import type Database from "better-sqlite3";
import type { DocumentMetadataPatch } from "../../src/core/library/document-metadata";
import type { DocumentRecord } from "../../src/types/LibraryTypes";

const KEPT_BATCHES = 200;

/** Undo of metadata changes, and what is known about each file. */
export function createSqliteMetadataHistory(db: Database.Database) {
  return {
    history: {
      add(batchId: string, documentId: number, before: DocumentMetadataPatch) {
        db.prepare("INSERT INTO metadata_history (batchId, documentId, before) VALUES (?, ?, ?)").run(batchId, documentId, JSON.stringify(before));
        db.prepare(`DELETE FROM metadata_history WHERE batchId NOT IN (
          SELECT batchId FROM metadata_history GROUP BY batchId ORDER BY MAX(id) DESC LIMIT ${KEPT_BATCHES})`).run();
      },
      take(batchId: string) {
        const rows = db.prepare<[string], { documentId: number; before: string }>(
          "SELECT documentId, before FROM metadata_history WHERE batchId = ?",
        ).all(batchId);
        db.prepare("DELETE FROM metadata_history WHERE batchId = ?").run(batchId);
        return rows.map((row) => ({ documentId: row.documentId, before: JSON.parse(row.before) as DocumentMetadataPatch }));
      },
    },
    pending: () => db.prepare<[], DocumentRecord>("SELECT * FROM documents WHERE metadataPending = 1").all(),
    setFileState(id: number, state: { pending?: boolean; embedded?: object }) {
      if (state.pending !== undefined) db.prepare("UPDATE documents SET metadataPending = ? WHERE id = ?").run(state.pending ? 1 : 0, id);
      if (state.embedded) db.prepare("UPDATE documents SET embeddedMetadata = ? WHERE id = ?").run(JSON.stringify(state.embedded), id);
    },
  };
}
