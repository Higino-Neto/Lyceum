import { formatNumber } from "../../../i18n";

/** Names of the formats, numbered when a book has two files of the same one. */
export function formatLabels(files: readonly { fileType?: string | null; filePath?: string | null }[]): string[] {
  const names = files.map((file) => (file.fileType || file.filePath?.split(".").pop() || "").toUpperCase());
  return names.map((name, index) => (
    names.filter((other) => other === name).length > 1 ? `${name} ${names.slice(0, index + 1).filter((other) => other === name).length}` : name
  ));
}

export function formatBytes(bytes: number, locale: string): string {
  const megabytes = bytes / 1_048_576;
  return megabytes >= 1
    ? `${formatNumber(megabytes, locale, { maximumFractionDigits: 1 })} MB`
    : `${formatNumber(Math.max(1, Math.round(bytes / 1024)), locale)} KB`;
}
