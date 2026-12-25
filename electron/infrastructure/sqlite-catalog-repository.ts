import type Database from "better-sqlite3";
import {
  ESSENTIAL_FIELDS, FACETS,
  type BookFacets, type EssentialField, type Facet, type FacetCounts, type FacetValue, type UntidyPage,
} from "../../src/core/library/catalog";
import { groupAuthorSpellings } from "../../src/core/library/naming";
import { joinPeople, joinTags, splitPeople, splitTags } from "../../src/core/library/valueLists";

/** Explicit status wins, otherwise it is inferred from progress. A book nobody chose one for is "unknown". */
export const EFFECTIVE_STATUS = `COALESCE(d.readingStatus,
  CASE
    WHEN COALESCE(d.numPages, 0) > 1 AND COALESCE(d.currentPage, 0) >= d.numPages THEN 'read'
    WHEN COALESCE(d.currentPage, 0) > 1 THEN 'reading'
    ELSE 'unknown'
  END)`;

// "pt-BR", "pt" and "por" are one language in the filters.
const LANGUAGE = `CASE LOWER(SUBSTR(COALESCE(d.language, ''), 1, 3))
  WHEN 'por' THEN 'pt' WHEN 'eng' THEN 'en' WHEN 'spa' THEN 'es' WHEN 'fre' THEN 'fr' WHEN 'fra' THEN 'fr'
  WHEN 'ger' THEN 'de' WHEN 'deu' THEN 'de' WHEN 'ita' THEN 'it' WHEN 'jpn' THEN 'ja' WHEN 'und' THEN ''
  ELSE LOWER(SUBSTR(COALESCE(d.language, ''), 1, 2)) END`;
const DECADE = "CASE WHEN d.publishDate GLOB '[12][0-9][0-9][0-9]*' THEN SUBSTR(d.publishDate, 1, 3) || '0' ELSE '' END";
const COLUMN_FACETS: Partial<Record<Facet, string>> = {
  mainSubject: "COALESCE(d.mainSubject, '')",
  series: "COALESCE(d.series, '')",
  language: LANGUAGE,
  decade: DECADE,
};

interface Conditions { where: string[]; values: unknown[] }
const marks = (values: readonly unknown[]) => values.map(() => "?").join(",");

/** SQL for the chosen facets over `documents d`. A tag also finds the ones below it ("Physics" finds "Physics/Optics"). */
export function facetConditions(facets: BookFacets | undefined): Conditions {
  const where: string[] = [];
  const values: unknown[] = [];
  for (const facet of FACETS) {
    const chosen = facets?.[facet];
    if (!chosen?.length) continue;
    if (facet === "tag") {
      where.push(`EXISTS (SELECT 1 FROM document_tags dt JOIN tags tg ON tg.id = dt.tagId WHERE dt.documentId = d.id AND (${
        chosen.map(() => "tg.name = ? COLLATE NOCASE OR SUBSTR(tg.name, 1, LENGTH(?) + 1) = ? || '/' COLLATE NOCASE").join(" OR ")}))`);
      for (const tag of chosen) values.push(tag, tag, tag);
    } else if (facet === "author") {
      where.push(`EXISTS (SELECT 1 FROM document_authors da JOIN authors a ON a.id = da.authorId WHERE da.documentId = d.id AND a.name IN (${marks(chosen)}))`);
      values.push(...chosen);
    } else {
      where.push(`${COLUMN_FACETS[facet]} IN (${marks(chosen)})`);
      values.push(...chosen);
    }
  }
  return { where, values };
}

export interface TextChange { fileHash: string; author?: string; subject?: string }

export interface CatalogRepository {
  facetCounts(): FacetCounts;
  authorSpellings(): Array<Array<{ name: string; count: number }>>;
  /** The new texts of every book that renaming a tag (and those below it) touches. */
  tagRenames(from: string, to: string | null): TextChange[];
  authorRenames(from: string[], to: string): TextChange[];
  untidy(limit: number, offset: number): UntidyPage;
}

export function createSqliteCatalogRepository(db: Database.Database): CatalogRepository {
  // Formats of one book count once.
  const BOOKS = "COUNT(DISTINCT COALESCE(NULLIF(d.bookId, ''), 'file:' || d.id))";
  return {
    facetCounts() {
      const column = (expression: string) => db.prepare<[], FacetValue>(`
        SELECT ${expression} AS value, ${BOOKS} AS count FROM documents d GROUP BY value HAVING value <> '' ORDER BY count DESC, value COLLATE NOCASE
      `).all();
      return {
        mainSubject: column(COLUMN_FACETS.mainSubject!),
        series: column(COLUMN_FACETS.series!),
        language: column(LANGUAGE),
        decade: column(DECADE).sort((a, b) => b.value.localeCompare(a.value)),
        tag: db.prepare<[], FacetValue>(`SELECT t.name AS value, ${BOOKS} AS count FROM tags t
          JOIN document_tags dt ON dt.tagId = t.id JOIN documents d ON d.id = dt.documentId GROUP BY t.id ORDER BY count DESC, value COLLATE NOCASE`).all(),
        author: db.prepare<[], FacetValue>(`SELECT a.name AS value, ${BOOKS} AS count FROM authors a
          JOIN document_authors da ON da.authorId = a.id JOIN documents d ON d.id = da.documentId GROUP BY a.id ORDER BY count DESC, value COLLATE NOCASE`).all(),
      };
    },
    authorSpellings() {
      return groupAuthorSpellings(this.facetCounts().author.map(({ value, count }) => ({ name: value, count })));
    },
    tagRenames(from, to) {
      const { where, values } = facetConditions({ tag: [from] });
      const old = from.toLowerCase();
      return db.prepare<unknown[], { fileHash: string; subject: string | null }>(`SELECT d.fileHash, d.subject FROM documents d WHERE ${where.join(" AND ")}`)
        .all(...values).map((row) => ({
          fileHash: row.fileHash,
          subject: joinTags(splitTags(row.subject).flatMap((tag) => {
            const lower = tag.toLowerCase();
            if (lower !== old && !lower.startsWith(`${old}/`)) return [tag];
            return to ? [to + tag.slice(from.length)] : [];
          })),
        }));
    },
    authorRenames(from, to) {
      const { where, values } = facetConditions({ author: from });
      const old = new Set(from);
      return db.prepare<unknown[], { fileHash: string; author: string | null }>(`SELECT d.fileHash, d.author FROM documents d WHERE ${where.join(" AND ")}`)
        .all(...values).map((row) => ({
          fileHash: row.fileHash,
          author: joinPeople(splitPeople(row.author).map((name) => (old.has(name) ? to : name))),
        }));
    },
    untidy(limit, offset) {
      const lacks = (field: string) => `(COALESCE(TRIM(d.${field}), '') = '')`;
      const base = `FROM documents d WHERE ${EFFECTIVE_STATUS} <> 'not_a_book' AND d.filePath IS NOT NULL`;
      const missing = ESSENTIAL_FIELDS.map(lacks).join(" + ");
      const count = (extra: string) => db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n ${base} AND ${extra}`).get()?.n ?? 0;
      const rows = db.prepare<[number, number], { id: number; fileHash: string } & Record<EssentialField, string | null>>(
        `SELECT d.id, d.fileHash, ${ESSENTIAL_FIELDS.map((field) => `d.${field}`).join(", ")} ${base} AND ${missing} > 0
         ORDER BY datetime(COALESCE(d.lastOpenedAt, d.importedAt)) DESC, d.id DESC LIMIT ? OFFSET ?`,
      ).all(limit, offset);
      return {
        items: rows.map((row) => ({ id: row.id, fileHash: row.fileHash, missing: ESSENTIAL_FIELDS.filter((field) => !row[field]?.trim()) })),
        total: count(`${missing} > 0`),
        complete: count(`${missing} = 0`),
      };
    },
  };
}
