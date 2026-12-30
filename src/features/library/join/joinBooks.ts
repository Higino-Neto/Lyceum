/** Groups of files that are about to be one book, as the metadata editor shows them. Pure. */
import type { JoinCover, JoinRequest } from "../../../core/library/library-books";
import { fold } from "../../../api/metadataSuggestions";
import { joinTags, splitTags } from "../../../core/library/valueLists";
import type { BookWithThumbnail, DocumentRecord } from "../../../types/LibraryTypes";
import type { EditorBooks } from "../metadata-editor/openBooks";
import { FIELDS, formOf, patchOfFields, type Field, type Form, type Option, type Options, type Subject } from "../metadata-editor/model";
import type { CoverChoice } from "../metadata-editor/useEditor";
import type { DuplicateBook, DuplicateGroup } from "../model/duplicates";

export type JoinGroupView = DuplicateGroup<DocumentRecord>;

const formOfFile = (file: DocumentRecord) => formOf(file as BookWithThumbnail);
const known = (file: DocumentRecord) => FIELDS.filter((field) => formOfFile(file)[field].trim()).length + Number(Boolean(file.thumbnailPath));

/** What is known best comes first: it is where the book takes its values from. */
export function orderedBooks(group: JoinGroupView): DuplicateBook<DocumentRecord>[] {
  const best = (book: DuplicateBook<DocumentRecord>) => Math.max(...book.files.map(known));
  return [...group.books]
    .map((book) => ({ ...book, files: [...book.files].sort((a, b) => known(b) - known(a)) }))
    .sort((a, b) => Number(Boolean(a.doubt)) - Number(Boolean(b.doubt)) || b.files.length - a.files.length || best(b) - best(a));
}
/** Books that start out of a group: the ones in doubt, next to others that are sure. */
export const startsOut = (group: JoinGroupView, book: DuplicateBook<DocumentRecord>) => group.sure && book.doubt !== null;
/** The file that stands for a group. */
export const mainFileOf = (group: JoinGroupView) => orderedBooks(group)[0]!.files[0]!;

function optionsOf(files: readonly DocumentRecord[]): Options {
  const options: Options = {};
  for (const field of FIELDS) {
    if (field === "rating") continue;
    const found = new Map<string, Option>();
    for (const file of files) {
      const value = formOfFile(file)[field].trim();
      for (const item of field === "subject" ? splitTags(value) : [value]) {
        if (item && !found.has(item)) found.set(item, { value: item, label: field === "mainSubject" ? file.mainSubjectLabel ?? undefined : undefined });
      }
    }
    options[field] = [...found.values()];
  }
  return options;
}

/** One entry for each group, with what its files say together. */
export function openGroups(groups: readonly JoinGroupView[]): EditorBooks {
  const options: Record<string, Options> = {};
  const covers: Record<string, BookWithThumbnail[]> = {};
  const entries = groups.map((group) => {
    const books = orderedBooks(group);
    const all = books.flatMap((book) => book.files);
    const sure = books.filter((book) => !startsOut(group, book)).flatMap((book) => book.files);
    const main = sure[0]!;
    const first = (field: Field) => sure.map((file) => formOfFile(file)[field]).find((value) => value.trim()) ?? "";
    options[main.fileHash] = optionsOf(all);
    covers[main.fileHash] = all.filter((file, index) => file.thumbnailPath && all.findIndex((other) => other.thumbnailPath === file.thumbnailPath) === index) as BookWithThumbnail[];
    return {
      ...main,
      ...Object.fromEntries(FIELDS.map((field) => [field, first(field)])),
      title: first("title") || main.title,
      subject: joinTags([...new Map(sure.flatMap((file) => splitTags(file.subject ?? "")).reverse().map((tag) => [fold(tag), tag])).values()].reverse()),
      rating: Math.max(...sure.map((file) => Number(file.rating) || 0)),
      thumbnailPath: sure.find((file) => file.thumbnailPath)?.thumbnailPath ?? null,
    } as BookWithThumbnail;
  });
  return { entries, joining: { options, covers } };
}

function coverOf(choice: CoverChoice): JoinCover {
  if (choice.kind === "web") return { kind: "web", url: choice.url };
  if (choice.kind === "stored") return { kind: "stored", fileHash: choice.fileHash };
  return { kind: "image", path: choice.path, crop: choice.crop };
}

/** What is asked for a group: every value as it is on the screen, also the ones left empty. */
export function joinRequest(files: readonly DocumentRecord[], entry: BookWithThumbnail, form: Form, subjects: readonly Subject[], cover?: CoverChoice): JoinRequest {
  // The cover in sight, when it is not the one the first file would give.
  const shown = files.find((file) => file.thumbnailPath && file.thumbnailPath === entry.thumbnailPath);
  const chosen: JoinCover | undefined = cover ? coverOf(cover) : shown && { kind: "stored", fileHash: shown.fileHash };
  return { fileHashes: files.map((file) => file.fileHash), patch: patchOfFields(form, FIELDS, subjects), cover: chosen };
}
