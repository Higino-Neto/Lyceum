/** What a sending to an e-reader takes and answers. */
import type { BookFormat, LyceumConversionOptions } from "../../src/lib/lyceum";
import type { KindleSendErrorCode, KindleSendStage } from "../../src/features/kindle/kindleSendPlan";

export interface KindleSendDevice {
  id: string;
  name: string;
  kind: "kindle" | "kobo" | "ereader";
  isMtp: boolean;
  rootPath?: string;
  devicePath?: string;
  storageName?: string;
  destinationLabel: string;
}

export interface KindleSendBookInput {
  fileHash: string;
  filePath: string;
  title: string;
  author?: string | null;
  fileType?: BookFormat | null;
  fileName?: string | null;
  publisher?: string | null;
  description?: string | null;
  publishDate?: string | null;
  language?: string | null;
  identifier?: string | null;
  asin?: string | null;
  subject?: string | null;
  series?: string | null;
  seriesIndex?: string | null;
  authorSort?: string | null;
  titleSort?: string | null;
  /** Page count of the printed edition, used to spread real page numbers. */
  printPageCount?: number | null;
}

export type KindlePageNumbersMode = "auto" | "off" | "target-count" | "estimate";

export interface KindleSendOptions {
  deviceId?: string;
  books: KindleSendBookInput[];
  convertToAzw3?: boolean;
  preserveMetadata?: boolean;
  organizeByAuthor?: boolean;
  /** The file goes to the bin of the computer after it is on the device. */
  removeSource?: boolean;
  /** Folder of the device; its usual one when left out. */
  destination?: string;
  /** Real page numbers via an APNX sidecar (USB only). Defaults to "auto". */
  pageNumbers?: KindlePageNumbersMode;
  charsPerPage?: number;
  /** Conversion settings (layout, images, fonts, Kindle profile...) for AZW3 output. */
  conversionOptions?: LyceumConversionOptions;
}

/** `detail` is the raw worker message (e.g. the chapter being converted). */
export type KindleSendProgress = (progress: number, stage: KindleSendStage, detail?: string) => void;

export interface KindleSendItemResult {
  fileHash: string;
  title: string;
  success: boolean;
  status: "sent" | "converted" | "skipped" | "error";
  outputName?: string;
  outputPath?: string;
  sourcePath?: string;
  verified?: boolean;
  bytes?: number;
  note?: string;
  error?: string;
  /** Translatable failure: the renderer picks the message from the code. */
  errorCode?: KindleSendErrorCode;
  errorParams?: Record<string, string | number>;
  /** Number of real pages written to the APNX sidecar, when one was copied. */
  pageCount?: number;
  /** The file of the computer went to the bin, because it was moved. */
  sourceRemoved?: boolean;
  /** Format actually delivered (e.g. "azw3", "epub"). */
  outputFormat?: string;
}

export interface KindleCopyResult {
  success: boolean;
  outputPath?: string;
  outputName?: string;
  verified?: boolean;
  bytes?: number;
  note?: string;
  error?: string;
}
