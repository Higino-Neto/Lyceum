import { BookOpen, FileText, Globe, Languages, NotebookPen, Search, type LucideIcon } from "lucide-react";
import type { TabLocation } from "../../../../types/DocumentTab";

/** Icon for what a tab shows, shared by the strip, the omnibox and drag previews. */
export function tabIcon(location: Pick<TabLocation, "kind" | "fileType">): LucideIcon {
  if (location.kind === "newtab") return Search;
  if (location.kind === "web") return Globe;
  if (location.kind === "notes") return NotebookPen;
  if (location.fileType === "lyceum") return Languages;
  return location.fileType === "pdf" ? FileText : BookOpen;
}

/** Display title without the file extension, the way browsers show page titles. */
export function tabTitle(location: Pick<TabLocation, "kind" | "fileName" | "url">, newTabLabel: string, notesLabel = "Notes"): string {
  if (location.kind === "newtab") return newTabLabel;
  if (location.kind === "notes") return notesLabel;
  if (location.kind === "web") return location.fileName || location.url || "";
  return location.fileName.replace(/\.(pdf|epub|lyceum)$/i, "") || location.fileName;
}
