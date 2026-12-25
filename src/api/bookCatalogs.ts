/** More catalogs for the metadata search. Each answers with candidates; none needs a key. */
import type { BookMetadataCandidate, MetadataSearchField, MetadataSearchSource } from "./bookMetadataSearch";

type Draft = Omit<BookMetadataCandidate, "sourceLabel" | "source" | "categories" | "authors"> & { authors?: string[]; categories?: string[] };
export interface CatalogRequest { query: string; field: MetadataSearchField; limit: number; signal: AbortSignal }
type Catalog = (request: CatalogRequest) => Promise<Draft[]>;

const text = (value: unknown): string | undefined =>
  typeof value === "string" || typeof value === "number" ? String(value).replace(/\s+/g, " ").trim() || undefined : undefined;
const list = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).map(text).filter((item): item is string => Boolean(item));
const plain = (value: unknown) => {
  const html = text(value);
  return html ? text(decode(html.replace(/<br\s*\/?>|<\/p>/gi, " ").replace(/<[^>]+>/g, ""))) : undefined;
};
const decode = (value: string) => value
  .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

async function get(url: string, signal: AbortSignal, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}
// The shape is checked field by field when it is read.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (url: string, signal: AbortSignal, init?: RequestInit): Promise<any> => (await get(url, signal, init)).json();

const onlyDigits = (value: string) => value.replace(/[^0-9Xx]/g, "").toUpperCase();
/** True for a real ISBN: the last digit checks the others. */
export function isValidIsbn(value: string): boolean {
  const isbn = onlyDigits(value);
  if (/^\d{13}$/.test(isbn)) {
    return /^97[89]/.test(isbn) && [...isbn].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10 === 0;
  }
  return /^\d{9}[\dX]$/.test(isbn) && [...isbn].reduce((sum, digit, index) => sum + (digit === "X" ? 10 : Number(digit)) * (10 - index), 0) % 11 === 0;
}
const isbns = (values: string[]) => {
  const found = values.flatMap((value) => value.match(/[\dXx][\dXx-]{8,16}[\dXx]/g) ?? []).map(onlyDigits).filter(isValidIsbn);
  return { isbn10: found.find((isbn) => isbn.length === 10), isbn13: found.find((isbn) => isbn.length === 13) };
};
const pagesOf = (value: string | undefined) => {
  const pages = Number(/(\d{2,5})\s*(?:p\b|pages|S\.|Seiten|págs?)/i.exec(value ?? "")?.[1]);
  return pages > 0 ? pages : undefined;
};
const elements = (xml: string, name: string) =>
  Array.from(xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, "gi")), (match) => text(decode(match[1]!)))
    .filter((item): item is string => Boolean(item));
/** Phrase for the query languages: a quote would end it. */
const phrase = (value: string) => value.replace(/["\\]/g, " ").trim();

const apple: Catalog = async ({ query, field, limit, signal }) => {
  const isbn = field === "isbn";
  const countries = isbn ? ["br", "us"] : ["br"];
  for (const country of countries) {
    const params = new URLSearchParams(isbn
      ? { isbn: onlyDigits(query), country, entity: "ebook" }
      : { term: query, media: "ebook", country, limit: String(limit), ...(field === "author" ? { attribute: "authorTerm" } : {}) });
    const data = await json(`https://itunes.apple.com/${isbn ? "lookup" : "search"}?${params}`, signal);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const results = ((data.results ?? []) as any[]).filter((item) => item?.kind === "ebook").map((item): Draft => ({
      id: String(item.trackId),
      title: text(item.trackName) ?? "",
      authors: (text(item.artistName) ?? "").split(/\s*(?:,|&)\s*/).filter(Boolean),
      publishedDate: text(item.releaseDate)?.slice(0, 10),
      categories: list(item.genres).filter((genre) => !/^(livros|books)$/i.test(genre)),
      description: plain(item.description),
      thumbnailUrl: text(item.artworkUrl100)?.replace(/\/\d+x\d+bb\.(\w+)$/, "/1400x1400bb.$1"),
      externalUrl: text(item.trackViewUrl),
      ...(isbn ? isbns([query]) : {}),
    }));
    if (results.length > 0) return results;
  }
  return [];
};

const brasil: Catalog = async ({ query, field, signal }) => {
  if (field !== "isbn") return [];
  const response = await fetch(`https://brasilapi.com.br/api/isbn/v1/${onlyDigits(query)}`, { signal });
  if (response.status === 404 || response.status === 400) return [];
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const book = await response.json();
  return [{
    id: text(book.isbn) ?? query,
    title: text(book.title) ?? "",
    subtitle: text(book.subtitle),
    // The publisher registers the translator among the authors, without a role.
    authors: list(book.authors),
    publisher: text(book.publisher),
    publishedDate: text(book.year),
    description: plain(book.synopsis),
    categories: list(book.subjects ?? []),
    pageCount: Number(book.page_count) || undefined,
    thumbnailUrl: text(book.cover_url),
    ...isbns([text(book.isbn) ?? query]),
  }];
};

/** "Dom Casmurro / Machado de Assis ; trad. ..." : the slash starts who made it. */
function dublinCore(record: string): Draft {
  const [title = "", subtitle] = (elements(record, "title")[0] ?? "").split(" / ")[0]!.split(/\s+:\s+/);
  const identifiers = elements(record, "identifier");
  const role = (person: string) => person.replace(/\s*\[[^\]]*\]\s*$/, "").replace(/\s*\(\d{4}-[^)]*\)/, "").replace(/\.\s+[^.]*$/, "");
  const contributors = elements(record, "contributor");
  const publisher = elements(record, "publisher")[0];
  return {
    id: "",
    title,
    subtitle,
    authors: elements(record, "creator").map(role),
    translator: contributors.filter((person) => /traduct|übersetz/i.test(person)).map(role)[0],
    // "Königswinter : Petersberg Verlag" and "A.M. Métailié (Paris)".
    publisher: publisher?.split(" : ").pop()?.replace(/\s*\([^)]*\)\s*$/, ""),
    publishedDate: /\d{4}/.exec(elements(record, "date")[0] ?? "")?.[0],
    language: elements(record, "language")[0],
    pageCount: pagesOf(elements(record, "format")[0]),
    categories: elements(record, "subject").map((subject) => subject.replace(/^[\d.]+\s+|^[A-Z]\s+/, "")),
    externalUrl: identifiers.find((identifier) => /^https?:/.test(identifier)),
    ...isbns(identifiers.filter((identifier) => !/^https?:/.test(identifier))),
  };
}

const bnf: Catalog = async ({ query, field, limit, signal }) => {
  const index = field === "isbn" ? "bib.isbn adj" : field === "author" ? "bib.author all" : "bib.title all";
  const params = new URLSearchParams({
    version: "1.2", operation: "searchRetrieve", recordSchema: "dublincore", maximumRecords: String(limit),
    query: `${index} "${phrase(query)}" and bib.doctype any "a"`,
  });
  const xml = await (await get(`https://catalogue.bnf.fr/api/SRU?${params}`, signal)).text();
  return elements2(xml, "recordData").map((record) => {
    const draft = dublinCore(record);
    return { ...draft, id: draft.externalUrl ?? draft.title };
  });
};

const dnb: Catalog = async ({ query, field, limit, signal }) => {
  const index = field === "isbn" ? "isbn" : field === "author" ? "atr" : "tit";
  const params = new URLSearchParams({
    version: "1.1", operation: "searchRetrieve", recordSchema: "oai_dc", maximumRecords: String(limit),
    query: `${index}="${phrase(field === "isbn" ? onlyDigits(query) : query)}"`,
  });
  const xml = await (await get(`https://services.dnb.de/sru/dnb?${params}`, signal)).text();
  return elements2(xml, "recordData").map((record) => {
    const draft = dublinCore(record);
    const number = /<dc:identifier[^>]*dnb:IDN[^>]*>([^<]+)</.exec(record)?.[1];
    return {
      ...draft,
      id: number ?? draft.title,
      externalUrl: number ? `https://d-nb.info/${number}` : undefined,
      thumbnailUrl: draft.isbn13 ? `https://portal.dnb.de/opac/mvb/cover?isbn=${draft.isbn13}` : undefined,
    };
  });
};
/** Raw inner markup, where `elements` gives text. */
function elements2(xml: string, name: string): string[] {
  return Array.from(xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, "gi")), (match) => match[1]!);
}

const archive: Catalog = async ({ query, field, limit, signal }) => {
  const index = field === "isbn" ? "isbn" : field === "author" ? "creator" : "title";
  const params = new URLSearchParams({ q: `${index}:"${phrase(query)}" AND mediatype:texts`, rows: String(limit), output: "json" });
  for (const name of ["identifier", "title", "creator", "publisher", "date", "language", "isbn", "description", "subject"]) params.append("fl[]", name);
  const data = await json(`https://archive.org/advancedsearch.php?${params}`, signal);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data.response?.docs ?? []) as any[]).map((item) => ({
    id: text(item.identifier) ?? "",
    title: list(item.title)[0] ?? "",
    authors: list(item.creator ?? []),
    publisher: list(item.publisher ?? [])[0],
    publishedDate: list(item.date ?? [])[0]?.slice(0, 4),
    language: list(item.language ?? [])[0],
    description: plain(list(item.description ?? [])[0]),
    categories: list(item.subject ?? []).flatMap((subject) => subject.split(";")).map((subject) => subject.trim()).slice(0, 6),
    thumbnailUrl: `https://archive.org/services/img/${encodeURIComponent(item.identifier)}`,
    externalUrl: `https://archive.org/details/${encodeURIComponent(item.identifier)}`,
    ...isbns(list(item.isbn ?? [])),
  }));
};

const crossref: Catalog = async ({ query, field, limit, signal }) => {
  const params = new URLSearchParams({ rows: String(limit) });
  if (field === "isbn") params.set("filter", `isbn:${onlyDigits(query)}`);
  else params.set(field === "author" ? "query.author" : "query.bibliographic", query);
  const data = await json(`https://api.crossref.org/works?${params}`, signal);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data.message?.items ?? []) as any[]).map((item) => ({
    id: text(item.DOI) ?? "",
    title: plain(item.title?.[0]) ?? "",
    subtitle: plain(item.subtitle?.[0]),
    authors: ((item.author ?? []) as Array<{ given?: string; family?: string; name?: string }>)
      .map((person) => person.name ?? [person.given, person.family].filter(Boolean).join(" ")).filter(Boolean),
    publisher: text(item.publisher),
    publishedDate: ((item.issued?.["date-parts"]?.[0] ?? []) as number[]).filter(Boolean).map((part) => String(part).padStart(2, "0")).join("-") || undefined,
    language: text(item.language),
    description: plain(item.abstract)?.replace(/^Abstract\s+/i, ""),
    categories: list(item.subject ?? []),
    series: plain(item["container-title"]?.[0]),
    externalUrl: text(item.URL),
    ...isbns(list(item.ISBN ?? [])),
  }));
};

const anilist: Catalog = async ({ query, field, limit, signal }) => {
  if (field !== "title") return [];
  const data = await json("https://graphql.anilist.co", signal, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      query: "query($s:String,$n:Int){Page(perPage:$n){media(search:$s,type:MANGA){id title{romaji english} staff(perPage:6){edges{role node{name{full}}}} startDate{year} genres description(asHtml:false) coverImage{extraLarge} siteUrl}}}",
      variables: { s: query, n: limit },
    }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data.data?.Page?.media ?? []) as any[]).map((item) => {
    const name = text(item.title?.english) ?? text(item.title?.romaji) ?? "";
    return {
      id: String(item.id),
      title: name,
      authors: ((item.staff?.edges ?? []) as Array<{ role?: string; node?: { name?: { full?: string } } }>)
        .filter((edge) => /story|art\b|original creator/i.test(edge.role ?? "")).map((edge) => edge.node?.name?.full ?? "").filter(Boolean),
      publishedDate: text(item.startDate?.year),
      description: plain(item.description),
      categories: list(item.genres ?? []),
      series: name,
      thumbnailUrl: text(item.coverImage?.extraLarge),
      externalUrl: text(item.siteUrl),
    };
  });
};

// Literary work, book, version, edition of a book, novel, book series.
const WIKIDATA_BOOKS = ["Q7725634", "Q571", "Q3331189", "Q47461344", "Q8261", "Q277759"];
const wikidata: Catalog = async ({ query, field, limit, signal }) => {
  if (field === "author") return [];
  const api = (parameters: Record<string, string>) =>
    json(`https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: "json", ...parameters })}`, signal);
  const wanted = field === "isbn"
    ? `haswbstatement:P212=${onlyDigits(query)}`
    : `${phrase(query)} haswbstatement:${WIKIDATA_BOOKS.map((kind) => `P31=${kind}`).join("|")}`;
  const found = await api({ action: "query", list: "search", srsearch: wanted, srlimit: String(Math.min(limit, 6)) });
  const ids = ((found.query?.search ?? []) as Array<{ title: string }>).map((entry) => entry.title);
  if (ids.length === 0) return [];
  const languages = "pt|en|es|fr|de";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const entities = Object.values((await api({ action: "wbgetentities", ids: ids.join("|"), props: "labels|claims", languages })).entities ?? {}) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const values = (entity: any, property: string): any[] => (entity.claims?.[property] ?? []).map((claim: any) => claim.mainsnak?.datavalue?.value).filter(Boolean);
  const linked = [...new Set(entities.flatMap((entity) => ["P50", "P655", "P179", "P136", "P123"].flatMap((property) => values(entity, property).map((value) => value.id as string))))].slice(0, 50);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const names = linked.length ? (await api({ action: "wbgetentities", ids: linked.join("|"), props: "labels", languages })).entities as Record<string, any> : {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const label = (entity: any) => text(["pt", "en", "es", "fr", "de"].map((language) => entity?.labels?.[language]?.value).find(Boolean));
  const labels = (entity: unknown, property: string) => values(entity, property).map((value) => label(names[value.id])).filter((name): name is string => Boolean(name));
  return entities.map((entity) => ({
    id: entity.id as string,
    title: label(entity) ?? "",
    authors: labels(entity, "P50"),
    translator: labels(entity, "P655")[0],
    publisher: labels(entity, "P123")[0],
    publishedDate: /^\+(\d{4})/.exec(values(entity, "P577")[0]?.time ?? "")?.[1],
    categories: labels(entity, "P136"),
    series: labels(entity, "P179")[0],
    seriesIndex: text(entity.claims?.P179?.[0]?.qualifiers?.P1545?.[0]?.datavalue?.value),
    externalUrl: `https://www.wikidata.org/wiki/${entity.id}`,
    ...isbns(values(entity, "P212").map(String)),
  }));
};

export const EXTRA_CATALOGS: Partial<Record<MetadataSearchSource, Catalog>> = { apple, brasil, bnf, dnb, archive, crossref, anilist, wikidata };
