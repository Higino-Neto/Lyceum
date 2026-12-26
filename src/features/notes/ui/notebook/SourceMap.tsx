import { memo, useMemo, useState } from "react";
import { densityBuckets, type MapMark } from "../../../../core/notes";
import { NOTE_SWATCHES } from "../../noteColors";

interface SourceMapProps {
  marks: MapMark[];
  orientation: "vertical" | "horizontal";
  selectedNoteId?: string | null;
  /** Titles shown on hover. */
  titles?: Map<string, string>;
  onPick?: (mark: MapMark) => void;
  className?: string;
  ariaLabel: string;
}

const BUCKETS = 48;

/**
 * The whole source as one line, with a tick for every passage that has a
 * note: at a glance, where the reader worked and where they did not.
 */
function SourceMapImpl({ marks, orientation, selectedNoteId, titles, onPick, className = "", ariaLabel }: SourceMapProps) {
  const [hovered, setHovered] = useState<MapMark | null>(null);
  const density = useMemo(() => densityBuckets(marks, BUCKETS), [marks]);
  const peak = Math.max(1, ...density);
  const vertical = orientation === "vertical";

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`relative ${vertical ? "h-full w-full" : "h-full w-full"} ${className}`}
      onMouseLeave={() => setHovered(null)}
    >
      {vertical ? (
        // A thin rail beside the list: only the marks carry colour.
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border" />
      ) : (
        // Density wash: darker where passages cluster.
        <div className="absolute inset-0 flex flex-row overflow-hidden rounded-sm bg-surface-muted">
          {density.map((count, index) => (
            <span
              key={index}
              className="flex-1 bg-primary"
              style={{ opacity: count === 0 ? 0 : 0.08 + (count / peak) * 0.22 }}
            />
          ))}
        </div>
      )}
      {marks.map((mark) => {
        const selected = mark.noteId === selectedNoteId;
        const offset = `${mark.position * 100}%`;
        const style = vertical
          ? { top: `calc(${offset} - 1px)`, left: mark.written ? 0 : 2, right: mark.written ? 0 : 2, height: selected ? 4 : 2 }
          : { left: `calc(${offset} - 1px)`, top: mark.written ? 2 : 5, bottom: mark.written ? 2 : 5, width: selected ? 4 : 3 };
        return (
          <button
            key={mark.anchorId}
            type="button"
            tabIndex={onPick ? 0 : -1}
            aria-label={titles?.get(mark.noteId) ?? ""}
            onMouseEnter={() => setHovered(mark)}
            onFocus={() => setHovered(mark)}
            onClick={(event) => {
              event.stopPropagation();
              onPick?.(mark);
            }}
            className={`absolute rounded-[1px] transition-shadow focus-visible:outline-none ${onPick ? "cursor-pointer hover:ring-1 hover:ring-foreground/60" : "pointer-events-none"} ${selected ? "z-10 ring-2 ring-foreground/60" : ""}`}
            style={{ ...style, backgroundColor: NOTE_SWATCHES[mark.color], opacity: mark.written ? 1 : 0.7 }}
          />
        );
      })}
      {hovered && titles?.get(hovered.noteId) && (
        <div
          className={`pointer-events-none absolute z-20 max-w-[240px] truncate rounded-sm border border-border-strong bg-overlay px-2 py-1 text-xs text-foreground shadow-lg ${vertical ? "left-full ml-2" : "bottom-full mb-2"}`}
          style={vertical ? { top: `calc(${hovered.position * 100}% - 12px)` } : { left: `min(calc(${hovered.position * 100}%), calc(100% - 240px))` }}
        >
          {titles.get(hovered.noteId)}
        </div>
      )}
    </div>
  );
}

export const SourceMap = memo(SourceMapImpl);
