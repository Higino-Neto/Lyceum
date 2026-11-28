/**
 * Recognizes what a user typed into the reader's omnibox when it is not a
 * library search: a web address, a DOI or an arXiv identifier. Shared by the
 * renderer (suggestions) and the main process (resolution), so it must stay
 * framework independent.
 */
export type WebLinkInput =
  | { kind: "url"; url: string }
  | { kind: "doi"; doi: string; url: string }
  | { kind: "arxiv"; id: string; url: string };

const DOI_PATTERN = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/[^\s]+)$/i;
const ARXIV_PATTERN = /^(?:arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)$/i;
const ARXIV_URL_PATTERN = /^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf)\/([^\s?#]+?)(?:\.pdf)?(?:[?#].*)?$/i;
// "example.org", "www.example.org/path": a host with a dot and a 2+ letter TLD.
const BARE_HOST_PATTERN = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,})(?::\d+)?(?:[/?#][^\s]*)?$/i;
// File names typed as searches ("notes.pdf") are not hosts.
const FILE_EXTENSIONS = new Set(["pdf", "epub", "mobi", "azw", "azw3", "kfx", "txt", "djvu", "cbz", "cbr", "doc", "docx", "md", "html", "htm", "lyceum"]);

function toHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function arxivPdfUrl(id: string): string {
  return `https://arxiv.org/pdf/${id}`;
}

export function parseWebLinkInput(raw: string): WebLinkInput | null {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return null;

  const doi = DOI_PATTERN.exec(value)?.[1];
  if (doi) {
    const id = doi.replace(/[.,;]+$/, "");
    return { kind: "doi", doi: id, url: `https://doi.org/${id}` };
  }

  const arxivUrlId = ARXIV_URL_PATTERN.exec(value)?.[1];
  if (arxivUrlId) {
    return { kind: "arxiv", id: arxivUrlId, url: `https://arxiv.org/abs/${arxivUrlId}` };
  }

  const arxivId = ARXIV_PATTERN.exec(value)?.[1];
  if (arxivId && (/^arxiv:/i.test(value) || /^\d{4}\.\d{4,5}/.test(arxivId))) {
    return { kind: "arxiv", id: arxivId, url: `https://arxiv.org/abs/${arxivId}` };
  }

  if (/^https?:\/\//i.test(value)) {
    const url = toHttpUrl(value);
    return url ? { kind: "url", url } : null;
  }

  const topLevelDomain = BARE_HOST_PATTERN.exec(value)?.[1];
  if (topLevelDomain && !FILE_EXTENSIONS.has(topLevelDomain.toLowerCase())) {
    const url = toHttpUrl(`https://${value}`);
    return url ? { kind: "url", url } : null;
  }

  return null;
}

/** Stable tab key for a web page, ignoring the fragment. */
export function webLocationKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return `web:${parsed.toString()}`;
  } catch {
    return `web:${url}`;
  }
}
