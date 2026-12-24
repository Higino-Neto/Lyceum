import { useState } from "react";

/** Width over height of what is a book cover; anything else is shown whole. */
const COVER_RATIO = { min: 0.52, max: 0.88 };

/** A cover that fills its frame, trimmed at the edges instead of leaving blank bands. */
export default function CoverImage({ src, alt }: { src: string; alt: string }) {
  const [whole, setWhole] = useState(false);
  return (
    <img
      src={src}
      alt={alt}
      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
        const ratio = naturalWidth / Math.max(1, naturalHeight);
        setWhole(ratio < COVER_RATIO.min || ratio > COVER_RATIO.max);
      }}
      className={`h-full w-full ${whole ? "object-contain" : "object-cover"}`}
    />
  );
}
