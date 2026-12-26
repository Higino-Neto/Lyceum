import { useEffect, useRef, useState, type PointerEvent } from "react";
import { FilePlus2, Image, ImageUp, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslation } from "react-i18next";
import { COVER_FRAME, cropFor, type CoverCrop, type CoverMode } from "../core/library/coverCrop";
import Dialog from "./ui/Dialog";
import { Tip } from "./ui/Tip";

interface SetThumbnailDialogProps {
  isOpen: boolean;
  imagePath: string;
  fileHash: string;
  /** Only a PDF has a first page to keep. */
  canPrepend: boolean;
  /** The image is the cover the file already has: a PDF keeps its first page, cut to what is framed. */
  own?: boolean;
  onSetThumbnail: (mode: CoverMode, crop: CoverCrop) => void;
  onClose: () => void;
}

const FRAME_HEIGHT = 340;
const MAX_ZOOM = 4;

/** Fits an image in the page: it always fills it, and can be dragged and magnified. */
export default function SetThumbnailDialog({ isOpen, imagePath, fileHash, canPrepend, own = false, onSetThumbnail, onClose }: SetThumbnailDialogProps) {
  const { t } = useTranslation();
  const [source, setSource] = useState<string | null>(null);
  const [imageRatio, setImageRatio] = useState<number | null>(null);
  const [frameRatio, setFrameRatio] = useState(COVER_FRAME);
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: 0.5, y: 0.5 });
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isOpen || !imagePath) return;
    let current = true;
    setSource(null);
    setImageRatio(null);
    setZoom(1);
    setCenter({ x: 0.5, y: 0.5 });
    void window.api.readImageDataUrl(imagePath).then((result) => {
      if (current && result.success) setSource(result.data);
    });
    void window.api.getCoverFrame(fileHash).then((ratio) => {
      if (current) setFrameRatio(ratio);
    });
    return () => {
      current = false;
    };
  }, [fileHash, imagePath, isOpen]);

  const frameWidth = Math.min(FRAME_HEIGHT, FRAME_HEIGHT * frameRatio);
  const frameHeight = frameWidth / frameRatio;
  const crop = imageRatio ? cropFor(imageRatio, frameRatio, zoom, center) : null;

  const handleMove = (event: PointerEvent) => {
    if (!drag.current || !crop) return;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    drag.current = { x: event.clientX, y: event.clientY };
    // From the crop, not the last center: at an edge the drag does not pile up.
    setCenter({
      x: crop.x + crop.width / 2 - (dx / frameWidth) * crop.width,
      y: crop.y + crop.height / 2 - (dy / frameHeight) * crop.height,
    });
  };

  const actionClass = "flex h-9 cursor-pointer items-center gap-2 whitespace-nowrap rounded-sm px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <Dialog
      open={isOpen}
      onClose={onClose}
      title={t("dialogs:setThumbnail.title")}
      icon={<Image size={16} className="text-foreground-subtle" />}
      footer={(
        <>
          <button type="button" onClick={onClose} className={`${actionClass} mr-auto text-foreground-muted hover:bg-surface-muted hover:text-foreground`}>
            {t("dialogs:setThumbnail.actions.cancel")}
          </button>
          {canPrepend && !own && (
            <Tip content={t("dialogs:setThumbnail.modes.prependHint")}>
              <button type="button" disabled={!crop} onClick={() => crop && onSetThumbnail("prepend", crop)} className={`${actionClass} bg-surface-muted text-foreground hover:bg-border-strong`}>
                <FilePlus2 size={15} aria-hidden />
                {t("dialogs:setThumbnail.modes.prepend")}
              </button>
            </Tip>
          )}
          <Tip content={canPrepend && !own ? t("dialogs:setThumbnail.modes.replaceHint") : undefined}>
            <button type="button" disabled={!crop} onClick={() => crop && onSetThumbnail(own && canPrepend ? "crop" : "replace", crop)} className={`${actionClass} bg-primary text-primary-foreground hover:bg-primary-hover`}>
              <ImageUp size={15} aria-hidden />
              {t(own ? "dialogs:setThumbnail.actions.apply" : "dialogs:setThumbnail.modes.replace")}
            </button>
          </Tip>
        </>
      )}
    >
      <div
        className="relative mx-auto touch-none select-none overflow-hidden rounded-sm border border-border-strong bg-surface-muted active:cursor-grabbing"
        style={{ width: frameWidth, height: frameHeight, cursor: crop ? "grab" : undefined }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={handleMove}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onWheel={(event) => setZoom((current) => Math.min(MAX_ZOOM, Math.max(1, current * (event.deltaY < 0 ? 1.1 : 1 / 1.1))))}
      >
        {source && (
          <img
            src={source}
            alt={t("dialogs:setThumbnail.previewAlt")}
            draggable={false}
            onLoad={({ currentTarget }) => setImageRatio(currentTarget.naturalWidth / Math.max(1, currentTarget.naturalHeight))}
            className={`absolute max-w-none ${crop ? "" : "invisible"}`}
            style={crop ? {
              width: frameWidth / crop.width,
              height: frameHeight / crop.height,
              left: -(crop.x / crop.width) * frameWidth,
              top: -(crop.y / crop.height) * frameHeight,
            } : undefined}
          />
        )}
      </div>
      <div className="mx-auto flex items-center gap-2 text-foreground-subtle" style={{ width: frameWidth }}>
        <ZoomOut size={15} aria-hidden />
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          disabled={!crop}
          onChange={(event) => setZoom(Number(event.target.value))}
          aria-label={t("dialogs:setThumbnail.zoom")}
          className="min-w-0 flex-1 accent-primary"
        />
        <ZoomIn size={15} aria-hidden />
      </div>
    </Dialog>
  );
}
