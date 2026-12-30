import path from "node:path";
import type Database from "better-sqlite3";
import type {
  DocumentRecord,
  LibraryListQuery,
  LibraryListResult,
  LibrarySortOption,
} from "../../src/types/LibraryTypes";
import { EFFECTIVE_STATUS, facetConditions } from "./sqlite-catalog-repository";
import { parseFacets } from "../../src/core/library/catalog";
import type { LibraryOverview } from "../../src/core/library/overview";
import { fuzzyRank } from "../../src/core/shared/fuzzySearch";

/** A document with what is known about its book. */
const DOCUMENT = `d.*,
  (SELECT COUNT(*) FROM documents other WHERE other.libraryBookId = d.libraryBookId) AS bookFiles,
  (SELECT json_group_array(l.logId) FROM library_book_logs l WHERE l.libraryBookId = d.libraryBookId) AS logIds`;
type StoredDocument = Omit<DocumentRecord, "logIds"> & { logIds: string };
const read = (row: StoredDocument): DocumentRecord => ({ ...row, logIds: JSON.parse(row.logIds) as string[] });

const TITLE_ORDER = "LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath))";
const AUTHOR_ORDER = "LOWER(COALESCE(NULLIF(d.authorSort, ''), NULLIF(d.author, '')))";
const ADDED_ORDER = "datetime(COALESCE(d.importedAt, d.createdAt))";
const PROGRESS_ORDER = "CASE WHEN COALESCE(d.numPages, 0) > 0 THEN MIN(1.0, COALESCE(d.currentPage, 0) * 1.0 / d.numPages) ELSE 0 END";
// Books without the field always sort last, whatever the direction.
const missing = (expression: string) => `CASE WHEN ${expression} IS NULL OR ${expression} = '' THEN 1 ELSE 0 END`;

/** With these (the old and new default order) a search lists the best matches first. */
const RELEVANCE_SORTS = new Set<LibrarySortOption>(["title", "title_asc", "recent", "recent_desc"]);
const FUZZY_FALLBACK_SCAN_LIMIT = 20_000;

const ORDER_BY: Record<LibrarySortOption, string> = {
  title: "LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC, d.id ASC",
  recent: "datetime(COALESCE(d.lastOpenedAt, d.updatedAt, d.importedAt, d.createdAt)) DESC, d.id DESC",
  pages: "COALESCE(d.numPages, 0) DESC, LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC",
  size: "COALESCE(d.fileSize, 0) DESC, LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC",
  title_asc: "LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC, d.id ASC",
  title_desc: "LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) DESC, d.id DESC",
  recent_desc: "datetime(COALESCE(d.lastOpenedAt, d.updatedAt, d.importedAt, d.createdAt)) DESC, d.id DESC",
  recent_asc: "datetime(COALESCE(d.lastOpenedAt, d.updatedAt, d.importedAt, d.createdAt)) ASC, d.id ASC",
  pages_desc: "COALESCE(d.numPages, 0) DESC, LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC",
  pages_asc: "COALESCE(d.numPages, 0) ASC, LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC",
  size_desc: "COALESCE(d.fileSize, 0) DESC, LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC",
  size_asc: "COALESCE(d.fileSize, 0) ASC, LOWER(COALESCE(NULLIF(d.title, ''), d.fileName, d.filePath)) ASC",
  author_asc: `${missing(AUTHOR_ORDER)}, ${AUTHOR_ORDER} ASC, ${TITLE_ORDER} ASC, d.id ASC`,
  author_desc: `${missing(AUTHOR_ORDER)}, ${AUTHOR_ORDER} DESC, ${TITLE_ORDER} ASC, d.id DESC`,
  series_asc: `${missing("d.series")}, LOWER(d.series) ASC, CAST(d.seriesIndex AS REAL) ASC, ${TITLE_ORDER} ASC, d.id ASC`,
  series_desc: `${missing("d.series")}, LOWER(d.series) DESC, CAST(d.seriesIndex AS REAL) DESC, ${TITLE_ORDER} ASC, d.id DESC`,
  rating_desc: `COALESCE(d.rating, 0) DESC, ${TITLE_ORDER} ASC, d.id ASC`,
  rating_asc: `COALESCE(d.rating, 0) ASC, ${TITLE_ORDER} ASC, d.id ASC`,
  progress_desc: `${PROGRESS_ORDER} DESC, ${TITLE_ORDER} ASC, d.id ASC`,
  progress_asc: `${PROGRESS_ORDER} ASC, ${TITLE_ORDER} ASC, d.id ASC`,
  type_asc: `LOWER(COALESCE(d.fileType, '')) ASC, ${TITLE_ORDER} ASC, d.id ASC`,
  type_desc: `LOWER(COALESCE(d.fileType, '')) DESC, ${TITLE_ORDER} ASC, d.id DESC`,
  added_desc: `${ADDED_ORDER} DESC, d.id DESC`,
  added_asc: `${ADDED_ORDER} ASC, d.id ASC`,
};

export function tokenizeDocumentSearch(query: string): string {
  const tokens = query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[a-z0-9]+/g);
  return tokens?.map((token) => `${token}*`).join(" ") || "";
}

export interface DocumentQueryRepository {
  list(query?: LibraryListQuery): LibraryListResult;
  folderCounts(): Record<string, number>;
  overview(folderPath: string | null, includeSubfolders: boolean): LibraryOverview;
  all(): DocumentRecord[];
  byHash(fileHash: string): DocumentRecord | undefined;
  byFilePath(filePath: string): DocumentRecord | undefined;
  byTitle(title: string): DocumentRecord | undefined;
  byId(id: number): DocumentRecord | undefined;
  byLibraryBook(libraryBookId: string): DocumentRecord[];
  /** The files whose readings are in this logged book of the account. */
  byLog(logId: string): DocumentRecord[];
  lastOpened(): DocumentRecord | undefined;
  bySyncStatus(synced: boolean): DocumentRecord[];
  legacyCategories(): string[];
  searchTitles(query: string): DocumentRecord[];
  pendingProcessing(): DocumentRecord[];
}

/** Read-only document queries. A caller owns the connection and its migrations. */
export function createSqliteDocumentQueryRepository(
  db: Database.Database,
  libraryPath: string,
): DocumentQueryRepository {
  /**
   * FTS only matches word prefixes. When it finds nothing (usually a typo),
   * rank the filtered books with the shared fuzzy matcher instead.
   */
  function fuzzyFallback(
    search: string,
    where: string[],
    values: unknown[],
    limit: number,
    offset: number,
  ): LibraryListResult {
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const candidates = db.prepare<unknown[], StoredDocument>(
      `SELECT ${DOCUMENT} FROM documents d ${whereSql} LIMIT ${FUZZY_FALLBACK_SCAN_LIMIT}`,
    ).all(...values).map(read);
    const ranked = fuzzyRank(candidates, search, (document) => [
      { value: document.title, weight: 3 },
      { value: document.author, weight: 2 },
      { value: document.series, weight: 1.5 },
      { value: document.fileName, weight: 1 },
      { value: document.publisher, weight: 0.75 },
    ]);
    const items = ranked.slice(offset, offset + limit).map(({ item }) => item);
    return { items, total: ranked.length, limit, offset, hasMore: offset + items.length < ranked.length };
  }

  /** The files of a folder, with or without the ones further down. */
  function folderCondition(folderPath: string, includeSubfolders: boolean): { where: string; values: string[] } {
    const absoluteFolder = path.isAbsolute(folderPath) ? folderPath : path.join(libraryPath, folderPath);
    const folder = absoluteFolder.replace(/\\/g, "/");
    const filePath = "REPLACE(d.filePath, '\\', '/')";
    return includeSubfolders
      ? { where: `(d.folderPath = ? OR d.folderPath LIKE ? OR ${filePath} LIKE ?)`, values: [folder, `${folder}/%`, `${folder}/%`] }
      : { where: `(d.folderPath = ? OR (${filePath} LIKE ? AND ${filePath} NOT LIKE ?))`, values: [folder, `${folder}/%`, `${folder}/%/%`] };
  }

  const many = <P extends unknown[]>(rest: string) => (...values: P) =>
    db.prepare<P, StoredDocument>(`SELECT ${DOCUMENT} FROM documents d ${rest}`).all(...values).map(read);
  const one = <P extends unknown[]>(rest: string) => (...values: P) => {
    const row = db.prepare<P, StoredDocument>(`SELECT ${DOCUMENT} FROM documents d ${rest} LIMIT 1`).get(...values);
    return row && read(row);
  };

  return {
    all: many<[]>(""),
    byHash: one<[string]>("WHERE d.fileHash = ?"),
    byFilePath: one<[string]>("WHERE d.filePath = ?"),
    byTitle: one<[string]>("WHERE d.title = ?"),
    byId: one<[number]>("WHERE d.id = ?"),
    byLibraryBook: many<[string]>("WHERE d.libraryBookId = ? ORDER BY d.id"),
    byLog: many<[string]>("JOIN library_book_logs log ON log.libraryBookId = d.libraryBookId WHERE log.logId = ? ORDER BY d.id"),
    lastOpened: one<[]>("ORDER BY d.lastOpenedAt DESC"),
    bySyncStatus: (synced) => many<[number]>("WHERE d.isSynced = ?")(synced ? 1 : 0),
    legacyCategories: () => db.prepare<[], { category: string }>(
      "SELECT DISTINCT category FROM documents WHERE category IS NOT NULL",
    ).all().map((row) => row.category),
    searchTitles: (query) => many<[string]>("WHERE d.title LIKE ? LIMIT 10")(`%${query}%`),
    pendingProcessing: many<[]>("WHERE d.processingStatus = 'pending' OR d.processingStatus = 'failed'"),
    folderCounts() {
      const rows = db.prepare<[], { folderPath: string; count: number }>(`
        SELECT LOWER(RTRIM(REPLACE(folderPath, '\\', '/'), '/')) AS folderPath,
               COUNT(*) AS count
        FROM documents
        WHERE folderPath IS NOT NULL AND folderPath <> ''
        GROUP BY LOWER(RTRIM(REPLACE(folderPath, '\\', '/'), '/'))
      `).all();

      return Object.fromEntries(
        rows.filter((row) => Boolean(row.folderPath)).map((row) => [row.folderPath, row.count]),
      );
    },

    overview(folderPath, includeSubfolders) {
      const { where, values } = folderPath === null ? { where: "1 = 1", values: [] } : folderCondition(folderPath, includeSubfolders);
      const from = `FROM documents d WHERE ${where}`;
      const BOOKS = "COUNT(DISTINCT d.libraryBookId)";
      const totals = db.prepare<string[], Pick<LibraryOverview, "books" | "files" | "size" | "authors" | "lastAdded">>(`
        SELECT ${BOOKS} AS books, COUNT(*) AS files, COALESCE(SUM(d.fileSize), 0) AS size,
               COUNT(DISTINCT NULLIF(TRIM(LOWER(d.author)), '')) AS authors, MAX(COALESCE(d.importedAt, d.createdAt)) AS lastAdded ${from}
      `).get(...values)!;
      // Each format of a book has its own pages and rating: the book has the largest of them.
      const reading = db.prepare<string[], Pick<LibraryOverview, "pages" | "pagesRead" | "rating" | "rated">>(`
        SELECT COALESCE(SUM(pages), 0) AS pages, COALESCE(SUM(MIN(pages, pagesRead)), 0) AS pagesRead, AVG(NULLIF(rating, 0)) AS rating, COUNT(NULLIF(rating, 0)) AS rated
        FROM (SELECT MAX(COALESCE(d.numPages, 0)) AS pages,
                     MAX(CASE WHEN ${EFFECTIVE_STATUS} = 'read' THEN COALESCE(d.numPages, 0) WHEN COALESCE(d.currentPage, 0) > 1 THEN d.currentPage ELSE 0 END) AS pagesRead,
                     MAX(COALESCE(d.rating, 0)) AS rating
              ${from} GROUP BY d.libraryBookId)
      `).get(...values)!;
      return {
        ...totals,
        ...reading,
        statuses: db.prepare<string[], { value: string; count: number }>(`SELECT ${EFFECTIVE_STATUS} AS value, ${BOOKS} AS count ${from} GROUP BY value ORDER BY count DESC`).all(...values),
        formats: db.prepare<string[], { value: string; count: number; size: number }>(
          `SELECT LOWER(COALESCE(d.fileType, '')) AS value, COUNT(*) AS count, COALESCE(SUM(d.fileSize), 0) AS size ${from} GROUP BY value ORDER BY count DESC, size DESC`,
        ).all(...values),
        latest: db.prepare<string[], LibraryOverview["latest"][number]>(
          `SELECT d.id, d.title, d.author, d.fileType, d.fileHash, d.thumbnailPath ${from}
           GROUP BY d.libraryBookId ORDER BY datetime(MAX(COALESCE(d.importedAt, d.createdAt))) DESC, d.id DESC LIMIT 5`,
        ).all(...values),
      };
    },

    list(query: LibraryListQuery = {}) {
      const limit = Math.min(Math.max(query.limit ?? 60, 1), 200);
      const offset = Math.max(query.offset ?? 0, 0);
      const where: string[] = [];
      const values: unknown[] = [];
      let join = "";

      if (query.section === "synced") {
        where.push("d.isSynced = 1");
      } else if (query.section === "unsynced") {
        where.push("(d.isSynced IS NULL OR d.isSynced <> 1)");
      }

      const requestedStatuses = Array.isArray(query.readingStatuses)
        ? query.readingStatuses
        : query.readingStatus && query.readingStatus !== "all"
          ? [query.readingStatus]
          : [];

      if (requestedStatuses.length > 0) {
        where.push(`${EFFECTIVE_STATUS} IN (${requestedStatuses.map(() => "?").join(",")})`);
        values.push(...requestedStatuses);
      } else if (Array.isArray(query.readingStatuses)) {
        // Everything hidden by the eye filters.
        where.push("1 = 0");
      }

      if (query.fileType && query.fileType !== "all") {
        const fileTypes = String(query.fileType)
          .split(",")
          .map((type) => type.trim().toLowerCase())
          .filter(Boolean);
        if (fileTypes.length === 1) {
          where.push("LOWER(COALESCE(d.fileType, '')) = ?");
          values.push(fileTypes[0]);
        } else if (fileTypes.length > 1) {
          where.push(`LOWER(COALESCE(d.fileType, '')) IN (${fileTypes.map(() => "?").join(",")})`);
          values.push(...fileTypes);
        }
      }

      if (query.folderPath !== undefined && query.folderPath !== null) {
        const folder = folderCondition(query.folderPath, query.includeSubfolders !== false);
        where.push(folder.where);
        values.push(...folder.values);
      }

      for (const conditions of [
        facetConditions(parseFacets(query.facets)),
      ]) {
        if (!conditions) continue;
        where.push(...conditions.where);
        values.push(...conditions.values);
      }

      const ftsQuery = query.search ? tokenizeDocumentSearch(query.search) : "";
      // Filters without the text match, reused by the typo-tolerant fallback.
      const filterWhere = [...where];
      const filterValues = [...values];
      if (ftsQuery) {
        join = "INNER JOIN documents_fts fts ON fts.documentId = d.id";
        where.push("documents_fts MATCH ?");
        values.push(ftsQuery);
      }

      const sort = query.sort || "title";
      // While searching with the default (title) order, best matches come
      // first: title hits weigh more than author, folder or format hits.
      const orderBy = ftsQuery && RELEVANCE_SORTS.has(sort)
        ? `bm25(documents_fts, 0.0, 10.0, 4.0, 1.0, 0.5) ASC, ${ORDER_BY[sort]}`
        : ORDER_BY[sort];

      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const baseSql = `FROM documents d ${join} ${whereSql}`;
      const total = db.prepare<unknown[], { total: number }>(
        `SELECT COUNT(*) as total ${baseSql}`,
      ).get(...values)?.total ?? 0;

      if (ftsQuery && total === 0) {
        return fuzzyFallback(query.search!, filterWhere, filterValues, limit, offset);
      }

      const items = db.prepare<unknown[], StoredDocument>(
        `SELECT ${DOCUMENT} ${baseSql}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      ).all(...values, limit, offset).map(read);

      return { items, total, limit, offset, hasMore: offset + items.length < total };
    },
  };
}
