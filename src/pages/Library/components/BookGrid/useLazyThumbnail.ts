import { useEffect, useState } from "react";
import { defaultCoverSrc } from "../../../../features/library/cover/defaultCoverSrc";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";

const NOTHING_YET = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

function ownCover(book: BookWithThumbnail): string | undefined {
  if (book.thumbnail) return book.thumbnail;
  if (book.thumbnailPath) {
    const baseName = book.thumbnailPath.split(/[/\\]/).pop() || "";
    const hash = baseName.split("-")[0];
    if (/^[a-f0-9]{64}$/i.test(hash)) return `thumb://${hash}`;
  }
  return undefined;
}

/** Address of the cover of a book: its own, or the one Lyceum draws for it. */
export function useLazyThumbnail(book: BookWithThumbnail): string {
  const own = ownCover(book);
  const path = own ? null : book.thumbnailPath;
  const [read, setRead] = useState<{ path: string; image: string | null } | null>(null);

  useEffect(() => {
    if (!path || !window.api?.getThumbnail) return;
    let canceled = false;
    void window.api.getThumbnail(path).then((image) => {
      if (!canceled) setRead({ path, image: image || null });
    });
    return () => { canceled = true; };
  }, [path]);

  if (own) return own;
  if (path && read?.path !== path) return NOTHING_YET;
  return (path && read?.image) || defaultCoverSrc(book);
}
