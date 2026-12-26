import { useEffect, useState } from "react";
import { defaultCoverSrc } from "../../../../features/library/cover/defaultCoverSrc";
import { useCoverAddress } from "../../../../features/library/cover/coverVersions";
import type { BookWithThumbnail } from "../../../../types/LibraryTypes";

const NOTHING_YET = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** Address of the cover of a book: its own, or the one Lyceum draws for it. */
export function useLazyThumbnail(book: BookWithThumbnail): string {
  const address = useCoverAddress(book.thumbnailPath);
  const own = book.thumbnail || address;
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
