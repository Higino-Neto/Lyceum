import { useEffect, useState } from "react";
import { BookOpen, Check, Crop, FileImage, ImageUp, Link2, LoaderCircle } from "lucide-react";
import toast from "react-hot-toast";
import CoverImage from "../../../components/CoverImage";
import SetThumbnailDialog from "../../../components/SetThumbnailDialog";
import { Segments } from "../../../components/ui/Segments";
import { Tip } from "../../../components/ui/Tip";
import type { CoverCrop, CoverMode } from "../../../core/library/coverCrop";
import { useTranslation } from "../../../i18n";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { fileHashOf } from "./openBooks";
import { useEditorContext } from "./useEditor";

/** Catalogs answer with a dot when they have no cover. */
const SMALLEST_COVER = 40;
const ICON_BUTTON = "flex h-9 cursor-pointer items-center justify-center rounded-sm border border-border bg-surface text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40";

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

/** The covers of some files, by where they are. */
function useStoredCovers(files: readonly BookWithThumbnail[]): Readonly<Record<string, string | null>> {
  const [images, setImages] = useState<Record<string, string | null>>({});
  const wanted = JSON.stringify([...new Set(files.flatMap((file) => file.thumbnailPath ?? []))]);
  useEffect(() => {
    let live = true;
    const paths = JSON.parse(wanted) as string[];
    if (paths.length > 0) void window.api.getThumbnails(paths).then((found: Record<string, string | null>) => { if (live) setImages(found); }).catch(() => undefined);
    return () => { live = false; };
  }, [wanted]);
  return images;
}

/** The cover the book will have, and the ones found for it. */
export default function CoverPanel({ book }: { book: BookWithThumbnail }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  /** The image being fitted, and where it came from. */
  const [fitting, setFitting] = useState<{ path: string; from: "image" | "own"; url?: string } | null>(null);
  const [busy, setBusy] = useState<"own" | "adjust" | null>(null);
  const joining = editor.joining;
  const fileCovers = joining?.covers[book.fileHash] ?? [];
  const images = useStoredCovers(fileCovers);
  const current = editor.coverOf(book);
  const fileHash = fileHashOf(book);
  const choice = editor.covers[book.fileHash];
  const shown = choice?.preview ?? current;
  // In a book that is being joined, only the library gets the cover.
  const isPdf = book.fileType === "pdf" && !joining;
  const ownMode: CoverMode = isPdf || joining ? "library" : "replace";
  const web = editor.webCovers.filter(({ url }) => !broken.has(url));
  const drop = (url: string) => setBroken((old) => new Set(old).add(url));

  const chooseImage = async () => {
    const path = await window.api.openImageDialog();
    if (path) setFitting({ path, from: "image" });
  };
  const takeImage = async (mode: CoverMode, crop: CoverCrop) => {
    if (!fitting) return;
    const { path, from, url } = fitting;
    setFitting(null);
    const image = await window.api.readImageDataUrl(path);
    if (!image.success) return;
    const preview = await cut(image.data, crop);
    editor.setCover(book, from === "own" ? { kind: "own", path, crop, mode, preview } : { kind: "image", path, crop, mode, preview, url });
  };
  /** Nothing changes until the book is saved, and the current cover stays among the choices. */
  const takeOwnCover = async () => {
    setBusy("own");
    const path = await window.api.getOwnCover(fileHash).catch(() => null);
    const image = path ? await window.api.readImageDataUrl(path) : null;
    setBusy(null);
    if (path && image?.success) editor.setCover(book, { kind: "own", path, preview: image.data, mode: ownMode });
    else toast.error(t("library:metadata.noOwnCover"));
  };
  const adjust = async () => {
    if (choice?.kind === "image" || choice?.kind === "own") {
      setFitting({ path: choice.path, from: choice.kind, url: choice.kind === "image" ? choice.url : undefined });
      return;
    }
    setBusy("adjust");
    const url = choice?.kind === "web" ? choice.url : undefined;
    const path = url
      ? await window.api.getWebCover(url).catch(() => null)
      : await window.api.getOwnCover(fileHash).catch(() => null) ?? (choice?.kind === "stored" ? fileCovers.find((file) => file.fileHash === choice.fileHash) : book)?.thumbnailPath;
    setBusy(null);
    if (path) setFitting(url ? { path, from: "image", url } : { path, from: "own" });
    else toast.error(t("library:metadata.coverFailed"));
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
      <CoverImage src={image} alt="" lazy onError={() => drop(key)} onSize={(width) => { if (width < SMALLEST_COVER) drop(key); }} />
      {chosen && <span className="absolute bottom-0.5 right-0.5 rounded-sm bg-primary p-0.5 text-primary-foreground"><Check size={10} /></span>}
    </button>
  );

  return (
    <aside className="min-h-0 space-y-3 overflow-y-auto border-l border-border p-4">
      <div className="flex aspect-[2/3] w-full items-center justify-center overflow-hidden rounded-sm border border-border bg-surface-muted">
        {shown ? <CoverImage key={shown} src={shown} alt={t("library:metadata.cover")} /> : <BookOpen size={28} className="text-foreground-subtle" aria-hidden />}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Tip content={t("library:metadata.chooseImage")}>
          <button type="button" aria-label={t("library:metadata.chooseImage")} onClick={() => void chooseImage()} className={ICON_BUTTON}><ImageUp size={15} /></button>
        </Tip>
        <Tip content={t("library:metadata.ownCover")}>
          <button type="button" aria-label={t("library:metadata.ownCover")} aria-pressed={choice?.kind === "own"} disabled={busy !== null} onClick={() => void takeOwnCover()} className={`${ICON_BUTTON} ${choice?.kind === "own" ? "border-primary text-primary" : ""}`}>
            {busy === "own" ? <LoaderCircle size={15} className="animate-spin" /> : <FileImage size={15} />}
          </button>
        </Tip>
        <Tip content={t("library:metadata.adjustCover")}>
          <button type="button" aria-label={t("library:metadata.adjustCover")} disabled={busy !== null || (!shown && !book.filePath)} onClick={() => void adjust()} className={ICON_BUTTON}>
            {busy === "adjust" ? <LoaderCircle size={15} className="animate-spin" /> : <Crop size={15} />}
          </button>
        </Tip>
      </div>
      {editor.hasOwnCover(book) && (
        <button type="button" onClick={() => editor.linkCover(book)} className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-sm border border-border text-sm text-foreground hover:bg-surface-muted">
          <Link2 size={14} aria-hidden />{t("library:metadata.backToGeneral")}
        </button>
      )}
      {isPdf && choice && choice.kind !== "own" && (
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
      {(web.length > 0 || choice || fileCovers.length > 1) && (
        <div className="grid grid-cols-4 gap-2">
          {current && tile("current", current, !choice, () => editor.setCover(book, undefined), t("library:metadata.currentCover"))}
          {fileCovers.filter((file) => file.thumbnailPath !== book.thumbnailPath && images[file.thumbnailPath!]).map((file) => {
            const image = images[file.thumbnailPath!]!;
            return tile(file.fileHash, image, choice?.kind === "stored" && choice.fileHash === file.fileHash,
              () => editor.setCover(book, { kind: "stored", fileHash: file.fileHash, preview: image, mode: "library" }), t("library:metadata.useCover"));
          })}
          {choice?.kind === "own" && tile("own", choice.preview, true, () => undefined, t("library:metadata.ownCover"))}
          {choice?.kind === "image" && !choice.url && tile("image", choice.preview, true, () => undefined, t("library:metadata.useCover"))}
          {web.map(({ url }) => tile(url, url, (choice?.kind === "web" || choice?.kind === "image") && choice.url === url,
            () => editor.setCover(book, { kind: "web", url, preview: url, mode: choice?.kind === "web" || choice?.kind === "image" ? choice.mode : "replace" }), t("library:metadata.useCover")))}
        </div>
      )}
      <SetThumbnailDialog
        isOpen={fitting !== null}
        imagePath={fitting?.path ?? ""}
        own={fitting?.from === "own"}
        fileHash={fileHash}
        canPrepend={isPdf}
        onSetThumbnail={(mode, crop) => void takeImage(mode, crop)}
        onClose={() => setFitting(null)}
      />
    </aside>
  );
}
