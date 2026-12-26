import { renderBookCover } from "../../../core/library/bookCover/bookCover";
import { getTitleWithoutExtension } from "../model/folders";

const LIMIT = 600;
const drawn = new Map<string, string>();

interface Titled { title?: string | null; author?: string | null; fileType?: string | null; fileName?: string | null }

/** Image address of the cover Lyceum draws for a book that has none. */
export function defaultCoverSrc({ title, author, fileType, fileName }: Titled): string {
  const name = getTitleWithoutExtension(title || fileName || "", fileType ?? undefined);
  const key = `${name}\u0000${author ?? ""}`;
  const known = drawn.get(key);
  if (known) return known;
  const src = `data:image/svg+xml,${encodeURIComponent(renderBookCover(name, author))}`;
  if (drawn.size >= LIMIT) drawn.delete(drawn.keys().next().value!);
  drawn.set(key, src);
  return src;
}
