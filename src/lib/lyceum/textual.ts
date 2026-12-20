import type {
  LyceumTextualChapter,
  LyceumTextualContent,
  LyceumTextualResource,
  LyceumTocItem,
} from "./schema/types";

const ENTITY_MAP: Record<string, string> = {
  nbsp: "\u00a0",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  cent: "\u00a2",
  pound: "\u00a3",
  yen: "\u00a5",
  euro: "\u20ac",
  sect: "\u00a7",
  para: "\u00b6",
  middot: "\u00b7",
  laquo: "\u00ab",
  raquo: "\u00bb",
  deg: "\u00b0",
  plusmn: "\u00b1",
  sup2: "\u00b2",
  sup3: "\u00b3",
  acute: "\u00b4",
  micro: "\u00b5",
  frac14: "\u00bc",
  frac12: "\u00bd",
  frac34: "\u00be",
  iquest: "\u00bf",
  times: "\u00d7",
  divide: "\u00f7",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201a",
  ldquo: "\u201c",
  rdquo: "\u201d",
  bdquo: "\u201e",
  dagger: "\u2020",
  ddagger: "\u2021",
  bull: "\u2022",
  hellip: "\u2026",
  prime: "\u2032",
  Prime: "\u2033",
  lsaquo: "\u2039",
  rsaquo: "\u203a",
  oline: "\u203e",
  frasl: "\u2044",
  image: "\u2111",
  weierp: "\u2118",
  real: "\u211c",
  alefsym: "\u2135",
  larr: "\u2190",
  uarr: "\u2191",
  rarr: "\u2192",
  darr: "\u2193",
  harr: "\u2194",
  crarr: "\u21b5",
  lArr: "\u21d0",
  uArr: "\u21d1",
  rArr: "\u21d2",
  dArr: "\u21d3",
  hArr: "\u21d4",
  forall: "\u2200",
  part: "\u2202",
  exist: "\u2203",
  empty: "\u2205",
  nabla: "\u2207",
  isin: "\u2208",
  notin: "\u2209",
  ni: "\u220b",
  prod: "\u220f",
  sum: "\u2211",
  minus: "\u2212",
  lowast: "\u2217",
  radic: "\u221a",
  prop: "\u221d",
  infin: "\u221e",
  ang: "\u2220",
  and: "\u2227",
  or: "\u2228",
  cap: "\u2229",
  cup: "\u222a",
  int: "\u222b",
  there4: "\u2234",
  sim: "\u223c",
  cong: "\u2245",
  asymp: "\u2248",
  ne: "\u2260",
  equiv: "\u2261",
  le: "\u2264",
  ge: "\u2265",
  sub: "\u2282",
  sup: "\u2283",
  nsub: "\u2284",
  sube: "\u2286",
  supe: "\u2287",
  oplus: "\u2295",
  otimes: "\u2297",
  perp: "\u22a5",
  sdot: "\u22c5",
  lceil: "\u2308",
  rceil: "\u2309",
  lfloor: "\u230a",
  rfloor: "\u230b",
  lang: "\u2329",
  rang: "\u232a",
  loz: "\u25ca",
  spades: "\u2660",
  clubs: "\u2663",
  hearts: "\u2665",
  diams: "\u2666",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
};

const XML_ENTITY_NAMES = new Set(["amp", "lt", "gt", "quot", "apos"]);

const XHTML_ENTITY_MAP: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(ENTITY_MAP)
      .filter(([name]) => !XML_ENTITY_NAMES.has(name))
      .map(([name, value]) => [name, `&#${value.codePointAt(0)};`]),
  ),
};

/**
 * Characters XML 1.0 forbids (C0 controls except tab/LF/CR, U+FFFE/U+FFFF and
 * unpaired surrogates). HTML parsers accept them and PDF text extraction can
 * produce them (math fonts), but any XHTML/OPF containing one fails to parse.
 */
// eslint-disable-next-line no-control-regex
const XML_DISALLOWED = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

// Cheap test first: the full expression needs lookarounds on every surrogate.
// eslint-disable-next-line no-control-regex
const MAYBE_XML_DISALLOWED = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/;

export function stripXmlDisallowedCharacters(value: string): string {
  return MAYBE_XML_DISALLOWED.test(value) ? value.replace(XML_DISALLOWED, "") : value;
}

export function escapeXml(value: string) {
  return stripXmlDisallowedCharacters(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function decodeHtmlEntities(value: string) {
  if (!value.includes("&")) return value;
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z][a-z0-9]+);/gi, (match, entity) => ENTITY_MAP[entity] ?? ENTITY_MAP[entity.toLowerCase()] ?? match);
}

export function normalizeHtmlEntitiesForXhtml(value: string) {
  if (!value.includes("&")) return value;
  return value.replace(/&([a-z][a-z0-9]+);/gi, (match, entity) => {
    const normalized = entity.toLowerCase();
    if (XML_ENTITY_NAMES.has(normalized)) return match;
    return XHTML_ENTITY_MAP[entity] ?? XHTML_ENTITY_MAP[normalized] ?? match;
  });
}

/** Entities that decode to markup, and raw-text elements: they need the regular expressions below. */
const ESCAPED_MARKUP = /&(?:lt|gt|#0*6[02]|#x0*3[ce]);|<(?:script|style)/i;

function collapseWhitespace(value: string) {
  // Single plain spaces, nearly every match of /\s+/, are left alone.
  return value.replace(/[^\S ]\s*| \s+/g, " ").trim();
}

/** Replaces each `<…>` with a space. */
function dropTags(value: string) {
  let open = value.indexOf("<");
  if (open < 0) return value;
  let output = "";
  let position = 0;
  while (open >= 0) {
    const close = value.indexOf(">", open + 1);
    if (close < 0) break;
    if (close === open + 1) {
      open = value.indexOf("<", open + 1);
      continue;
    }
    output += `${value.slice(position, open)} `;
    position = close + 1;
    open = value.indexOf("<", position);
  }
  return output + value.slice(position);
}

export function stripHtml(value: string) {
  if (!ESCAPED_MARKUP.test(value)) {
    return collapseWhitespace(stripXmlDisallowedCharacters(decodeHtmlEntities(dropTags(value))));
  }
  return collapseWhitespace(stripXmlDisallowedCharacters(decodeHtmlEntities(value))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " "));
}

const BLOCK_TAGS = "address|article|aside|blockquote|caption|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul";
const BLOCK_BOUNDARY = new RegExp(`</?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi");

/**
 * Plain text of an XHTML document with its block structure: one paragraph per
 * line, a blank line between blocks, <br> as a line break. Head, scripts and
 * styles are dropped.
 */
export function htmlToPlainText(markup: string, options: { headings?: boolean } = {}) {
  const fullBody = markup.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? markup.replace(/<head\b[\s\S]*?<\/head>/i, "");
  const body = options.headings === false ? fullBody.replace(/<h([1-6])\b[\s\S]*?<\/h\1\s*>/gi, "") : fullBody;
  const withBreaks = body
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/<br\b[^>]*>/gi, "\uE000")
    .replace(BLOCK_BOUNDARY, "\uE001")
    .replace(/<[^>]+>/g, "");
  return stripXmlDisallowedCharacters(decodeHtmlEntities(withBreaks))
    .split("\uE001")
    .map((block) => block.split("\uE000").map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim()).join("\n").trim())
    .filter(Boolean)
    .join("\n\n");
}

export function isPlaceholderTitle(value?: string) {
  if (!value) return true;
  const clean = value.replace(/\s+/g, " ").trim().toLowerCase();
  return !clean || clean === "desconhecido" || clean === "unknown" || clean === "untitled";
}

export function extractBodyHtml(value: string) {
  return value.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? value;
}

export function wrapTextAsXhtml(title: string, paragraphs: string[]) {
  const body = paragraphs
    .filter(Boolean)
    .map((paragraph) => `    <p>${escapeXml(paragraph)}</p>`)
    .join("\n");

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(title)}</title>
</head>
<body>
  <h1>${escapeXml(title)}</h1>
${body}
</body>
</html>`;
}

export function buildTextualContent(
  chapters: LyceumTextualChapter[],
  options: {
    toc?: LyceumTocItem[];
    resources?: LyceumTextualResource[];
  } = {},
): LyceumTextualContent {
  const spine = chapters.map((chapter) => ({
    id: chapter.id,
    href: chapter.href,
    title: chapter.title,
    mediaType: chapter.mediaType,
    properties: chapter.properties,
    linear: true,
  }));
  const toc: LyceumTocItem[] = options.toc || spine.map((item) => ({
    ...item,
    level: 1,
  }));
  const fulltext = chapters
    .map((chapter) => stripHtml(chapter.xhtml))
    .filter(Boolean)
    .join("\n\n");

  return {
    chapters,
    spine,
    toc,
    fulltext,
    resources: options.resources || [],
  };
}

