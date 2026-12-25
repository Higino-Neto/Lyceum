import type Database from "better-sqlite3";
import { sortName } from "../../src/core/library/naming";
import { splitPeople, splitTags } from "../../src/core/library/valueLists";

/**
 * The author and subject texts of a document are the record; these tables are
 * an index over them, rebuilt for a document whenever one of them changes.
 */
interface IndexedDocument { id: number; author: string | null; subject: string | null }

function writer(db: Database.Database) {
  const clearAuthors = db.prepare("DELETE FROM document_authors WHERE documentId = ? AND role = 'author'");
  const clearTags = db.prepare("DELETE FROM document_tags WHERE documentId = ?");
  const addAuthor = db.prepare("INSERT OR IGNORE INTO authors (name, sortName) VALUES (?, ?)");
  const linkAuthor = db.prepare(`INSERT OR IGNORE INTO document_authors (documentId, authorId, role)
    SELECT ?, id, 'author' FROM authors WHERE name = ?`);
  const findTag = db.prepare<[string], { name: string }>("SELECT name FROM tags WHERE name = ? COLLATE NOCASE");
  const addTag = db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)");
  const linkTag = db.prepare("INSERT OR IGNORE INTO document_tags (documentId, tagId) SELECT ?, id FROM tags WHERE name = ?");
  return (document: IndexedDocument) => {
    clearAuthors.run(document.id);
    clearTags.run(document.id);
    for (const name of splitPeople(document.author)) {
      addAuthor.run(name, sortName(name));
      linkAuthor.run(document.id, name);
    }
    for (const tag of splitTags(document.subject)) {
      const name = findTag.get(tag)?.name ?? tag;
      addTag.run(name);
      linkTag.run(document.id, name);
    }
  };
}

function dropUnused(db: Database.Database) {
  db.exec(`
    DELETE FROM authors WHERE id NOT IN (SELECT authorId FROM document_authors);
    DELETE FROM tags WHERE id NOT IN (SELECT tagId FROM document_tags);
  `);
}

export function indexDocument(db: Database.Database, fileHash: string): void {
  const document = db.prepare<[string], IndexedDocument>("SELECT id, author, subject FROM documents WHERE fileHash = ?").get(fileHash);
  if (!document) return;
  db.transaction(() => {
    writer(db)(document);
    dropUnused(db);
  })();
}

export function indexAllDocuments(db: Database.Database): void {
  const write = writer(db);
  db.transaction(() => {
    for (const document of db.prepare<[], IndexedDocument>("SELECT id, author, subject FROM documents").all()) write(document);
    dropUnused(db);
  })();
}
