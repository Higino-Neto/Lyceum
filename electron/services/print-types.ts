import type { Duplex, PagesPerSheet, PrintSize } from "../../src/core/pdf/print";
import type { BookPdfRequest } from "./save-copy-types";
import type { PrintNote } from "./pdf-tools-types";

export interface PrinterChoice { name: string; label: string; isDefault: boolean }

export interface PrintBookRequest extends BookPdfRequest {
  /** Null: a PDF file, where the reader chooses. */
  printer: string | null;
  /** 1-based. */
  pages: number[];
  perSheet: PagesPerSheet;
  duplex: Duplex;
  paperSize: PrintSize;
  copies: number;
  gray: boolean;
  notes: PrintNote[];
  /** Name of the job. */
  title: string;
}

export type PrintBookResult = { success: true; filePath: string | null } | { success: false; error: string; canceled?: boolean };
