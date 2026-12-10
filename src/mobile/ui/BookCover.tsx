import { memo } from "react";
import type { MobileBook } from "../types";

const HUES = [152, 200, 24, 262, 340, 46, 186, 12, 228, 96];

function hueFor(text: string) {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) | 0;
  return HUES[Math.abs(hash) % HUES.length];
}

/**
 * Book cover: the extracted image when there is one (lazy, async decoding),
 * otherwise a typographic cover in a colour derived from the title. No SVG
 * files are generated per book any more.
 */
export const BookCover = memo(function BookCover({ book, className = "", eager = false }: { book: Pick<MobileBook, "title" | "author" | "fileType" | "thumbnailUrl" | "thumbnailSource">; className?: string; eager?: boolean }) {
  const image = book.thumbnailSource === "extracted" && book.thumbnailUrl ? book.thumbnailUrl : null;
  const hue = hueFor(book.title);
  return (
    <div className={`m-cover ${className}`} style={image ? undefined : { background: `linear-gradient(160deg, hsl(${hue} 32% 30%), hsl(${hue} 38% 16%))` }}>
      {image ? (
        <img src={image} alt="" loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />
      ) : (
        <div className="m-cover-fallback" aria-hidden="true">
          <span className="m-cover-fallback-format">{book.fileType.toUpperCase()}</span>
          <span>
            <span className="m-cover-fallback-title">{book.title}</span>
            {book.author && <span className="mt-1 block truncate text-[10px] opacity-75">{book.author}</span>}
          </span>
        </div>
      )}
    </div>
  );
});
