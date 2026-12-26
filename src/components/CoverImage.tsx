import { useState } from "react";

/** Width over height of what is a book cover; anything else is shown whole. */
const COVER_RATIO = { min: 0.52, max: 0.88 };

interface CoverImageProps {
  src: string;
  alt: string;
  lazy?: boolean;
  /** Its width in pixels, once known. */
  onSize?: (width: number) => void;
  onError?: () => void;
}

/** A cover that fills its frame, trimmed at the edges instead of leaving blank bands. */
export default function CoverImage({ src, alt, lazy = false, onSize, onError }: CoverImageProps) {
  const [whole, setWhole] = useState(false);
  return (
    <img
      src={src}
      alt={alt}
      loading={lazy ? "lazy" : undefined}
      referrerPolicy="no-referrer"
      onError={onError}
      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
        const ratio = naturalWidth / Math.max(1, naturalHeight);
        setWhole(ratio < COVER_RATIO.min || ratio > COVER_RATIO.max);
        onSize?.(naturalWidth);
      }}
      className={`h-full w-full ${whole ? "object-contain" : "object-cover"}`}
    />
  );
}
