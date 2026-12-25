import { useState, type SyntheticEvent } from "react";
import { BookOpen, Check, FileImage, ImageUp } from "lucide-react";
import toast from "react-hot-toast";
import SetThumbnailDialog from "../../../components/SetThumbnailDialog";
import { Segments } from "../../../components/ui/Segments";
import { Tip } from "../../../components/ui/Tip";
import type { CoverCrop } from "../../../core/library/coverCrop";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { useEditorContext, type CoverMode } from "./useEditor";

/** Catalogs answer with a dot when they have no cover. */
const SMALLEST_COVER = 40;
const ICON_BUTTON = "flex h-9 cursor-pointer items-center justify-center rounded-sm border border-border bg-surface text-foreground transition-colors hover:bg-surface-muted";

/** The chosen part of the image, as it will look. */
async function cut(source: string, crop: CoverCrop): Promise<string> {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 460;
  canvas.height = Math.round((460 * crop.height * image.naturalHeight) / (crop.width * image.naturalWidth));
  canvas.getContext("2d")?.drawImage(
    image, crop.x * image.naturalWidth, crop.y * image.naturalHeight, crop.width * image.naturalWidth, crop.height * image.naturalHeight,
    0, 0, canvas.width, canvas.height,
  );
  return canvas.toDataURL("image/jpeg", 0.9);
}

/** The cover the book will have, and the ones found for it. */
export default function CoverPanel({ book }: { book: BookWithThumbnail }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [imagePath, setImagePath] = useState("");
  const current = editor.thumbnails[book.fileHash];
  const choice = editor.covers[book.fileHash];
  const shown = choice?.preview ?? current;
  const isPdf = book.fileType === "pdf";
  const web = editor.webCovers.filter(({ url }) => !broken.has(url));
  const drop = (url: string) => setBroken((old) => new Set(old).add(url));

  const chooseImage = async () => {
    const path = await window.api.openImageDialog();
    if (path) setImagePath(path);
  };
  const takeImage = async (mode: CoverMode, crop: CoverCrop) => {
    const image = await window.api.readImageDataUrl(imagePath);
    if (image.success) editor.setCover(book, { kind: "image", path: imagePath, crop, mode, preview: await cut(image.data, crop) });
    setImagePath("");
  };
  const takeOwnCover = async () => {
    const result = await window.api.regenerateThumbnail(book.fileHash);
    const image = result.success && result.thumbnailPath ? await window.api.getThumbnail(result.thumbnailPath) : null;
    if (!image) {
      toast.error(t("library:detail.toasts.thumbnailRegenerateFailed"));
      return;
    }
    editor.setThumbnail(book, image);
    editor.setCover(book, undefined);
  };

  const tile = (key: string, image: string, chosen: boolean, onClick: () => void, label: string) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      aria-pressed={chosen}
      onClick={onClick}
      className={`relative aspect-[2/3] cursor-pointer overflow-hidden rounded-sm bg-surface-muted ${chosen ? "ring-2 ring-primary" : "opacity-85 hover:opacity-100"}`}
    >
      <img
        src={image}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => drop(key)}
        onLoad={({ currentTarget }: SyntheticEvent<HTMLImageElement>) => { if (currentTarget.naturalWidth < SMALLEST_COVER) drop(key); }}
        className="h-full w-full object-cover"
      />
      {chosen && <span className="absolute bottom-0.5 right-0.5 rounded-sm bg-primary p-0.5 text-primary-foreground"><Check size={10} /></span>}
    </button>
  );

  return (
    <aside className="min-h-0 space-y-3 overflow-y-auto border-l border-border p-4">
      <div className="flex aspect-[2/3] w-full items-center justify-center overflow-hidden rounded-sm border border-border bg-surface-muted">
        {shown ? <img src={shown} alt={t("library:metadata.cover")} referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <BookOpen size={28} className="text-foreground-subtle" aria-hidden />}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Tip content={t("library:metadata.chooseImage")}>
          <button type="button" aria-label={t("library:metadata.chooseImage")} onClick={() => void chooseImage()} className={ICON_BUTTON}><ImageUp size={15} /></button>
        </Tip>
        <Tip content={t("library:metadata.ownCover")}>
          <button type="button" aria-label={t("library:metadata.ownCover")} onClick={() => void takeOwnCover()} className={ICON_BUTTON}><FileImage size={15} /></button>
        </Tip>
      </div>
      {isPdf && choice && (
        <Segments<CoverMode>
          label={t("library:metadata.cover")}
          value={choice.mode}
          onChange={(mode) => editor.setCover(book, { ...choice, mode })}
          items={[
            { value: "replace", label: t("dialogs:setThumbnail.modes.replace"), title: t("dialogs:setThumbnail.modes.replaceHint") },
            { value: "prepend", label: t("dialogs:setThumbnail.modes.prepend"), title: t("dialogs:setThumbnail.modes.prependHint") },
          ]}
        />
      )}
      {(web.length > 0 || choice) && (
        <div className="grid grid-cols-4 gap-2">
          {current && tile("current", current, !choice, () => editor.setCover(book, undefined), t("library:metadata.currentCover"))}
          {choice?.kind === "image" && tile("image", choice.preview, true, () => undefined, t("library:metadata.useCover"))}
          {web.map(({ url }) => tile(url, url, choice?.kind === "web" && choice.url === url,
            () => editor.setCover(book, { kind: "web", url, preview: url, mode: choice?.mode ?? "replace" }), t("library:metadata.useCover")))}
        </div>
      )}
      <SetThumbnailDialog
        isOpen={Boolean(imagePath)}
        imagePath={imagePath}
        fileHash={book.fileHash}
        canPrepend={isPdf}
        onSetThumbnail={(mode, crop) => void takeImage(mode, crop)}
        onClose={() => setImagePath("")}
      />
    </aside>
  );
}
