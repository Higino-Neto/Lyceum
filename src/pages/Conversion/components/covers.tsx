/** Covers of the books in the queue. */
import { BookWithThumbnail } from "../../../types/LibraryTypes";
import { useLazyThumbnail } from "../../Library/components/BookGrid/useLazyThumbnail";

export function Cover({ book }: { book: BookWithThumbnail }) {
  return (
    <div className="h-20 w-14 flex-shrink-0 overflow-hidden rounded-sm">
      <img src={useLazyThumbnail(book)} alt={book.title} className="h-full w-full object-cover" />
    </div>
  );
}

export function MiniCover({ book }: { book: BookWithThumbnail }) {
  return (
    <div className="h-10 w-7 flex-shrink-0 overflow-hidden rounded-sm">
      <img src={useLazyThumbnail(book)} alt={book.title} className="h-full w-full object-cover" />
    </div>
  );
}
