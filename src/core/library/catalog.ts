/** How books are organised: facets and what a book lacks. Pure. */

export const FACETS = ["mainSubject", "tag", "author", "series", "language", "decade"] as const;
export type Facet = (typeof FACETS)[number];
export type BookFacets = Partial<Record<Facet, string[]>>;

export interface FacetValue { value: string; count: number }
export type FacetCounts = Record<Facet, FacetValue[]>;

/** What a book still lacks, for the cataloguing desk. */
export const ESSENTIAL_FIELDS = ["author", "description", "publishDate", "language", "publisher", "subject"] as const;
export type EssentialField = (typeof ESSENTIAL_FIELDS)[number];

export interface UntidyBook { id: number; fileHash: string; missing: EssentialField[] }
export interface UntidyPage { items: UntidyBook[]; total: number; complete: number }

const strings = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, 100);
  return list.length ? list : undefined;
};

export function parseFacets(value: unknown): BookFacets {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const facets: BookFacets = {};
  for (const facet of FACETS) {
    const values = strings(source[facet]);
    if (values) facets[facet] = values;
  }
  return facets;
}

export function toggleFacet(facets: BookFacets, facet: Facet, value: string): BookFacets {
  const chosen = facets[facet] ?? [];
  const values = chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value];
  const next = { ...facets };
  if (values.length > 0) next[facet] = values;
  else delete next[facet];
  return next;
}
