import type { NoteSource, NoteSourceInput } from "../../core/notes";
import type { TabLocation } from "../../types/DocumentTab";
import { bookLocation, webLocation } from "../reader-tabs/model/locations";

/** What a reading tab is, as a notes source (lyceum learning tabs have their own annotations). */
export function sourceFromLocation(location: TabLocation): NoteSourceInput | null {
  if (location.kind === "web" && location.url) {
    return { key: location.fileHash, kind: "web", title: location.fileName || location.url, url: location.url };
  }
  if (location.kind === "book" && location.fileHash && location.fileType !== "lyceum") {
    return {
      key: location.fileHash,
      kind: "book",
      title: location.fileName.replace(/\.(pdf|epub)$/i, "") || location.fileName,
      fileType: location.fileType,
      filePath: location.filePath ?? null,
    };
  }
  return null;
}

/** Where to reopen a source from one of its notes. */
export function locationFromSource(source: Pick<NoteSource, "key" | "kind" | "title" | "fileType" | "filePath" | "url">): TabLocation | null {
  if (source.kind === "web") return source.url ? webLocation(source.url, source.title) : null;
  const fileType = source.fileType ?? "pdf";
  return bookLocation(source.key, `${source.title}.${fileType}`, fileType, { filePath: source.filePath ?? undefined, source: "library" });
}
