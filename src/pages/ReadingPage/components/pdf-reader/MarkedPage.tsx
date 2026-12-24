import { useState } from "react";
import { useTranslation } from "../../../../i18n";
import type { marksToPrint } from "./bookMarks";

/** A page with its marks and paper, as it will be in the file. */
export function MarkedPage({ picture, page, marks, paper, className = "" }: {
  picture: string;
  page: number;
  marks: ReturnType<typeof marksToPrint>;
  paper: { color: string; dark: boolean } | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const [ratio, setRatio] = useState(0.7);
  return (
    // As large as fits, with the box of the page and not of the picture's own
    // size: the marks are placed by fractions of it.
    <span className="flex min-h-0 w-full flex-1 items-center justify-center" style={{ containerType: "size" }}>
      <span className={`relative isolate block flex-shrink-0 ${className}`} style={{ aspectRatio: ratio, width: `min(100cqw, ${ratio * 100}cqh)` }}>
        <img
          src={picture}
          alt={t("pdf:bookEdge.previewPage", { page })}
          onLoad={({ currentTarget }) => setRatio(currentTarget.naturalWidth / currentTarget.naturalHeight || 0.7)}
          className="block h-full w-full"
          style={paper?.dark ? { filter: "invert(1)" } : undefined}
        />
        {paper && <span className={`absolute inset-0 ${paper.dark ? "mix-blend-lighten" : "mix-blend-multiply"}`} style={{ background: paper.color }} />}
        {marks.flatMap((mark, place) => mark.rects.map((rect, part) => (
          <span
            key={`${place}-${part}`}
            className="absolute"
            style={{ left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%`, background: mark.color, opacity: 0.4 }}
          />
        )))}
      </span>
    </span>
  );
}
