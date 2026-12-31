import type { ConversionOptions } from "../../contexts/ConversionQueueContext";
import { isAccountBook } from "../devices/account/model";
import { selectedEngine } from "../conversion/converterEngine";
import { loadKindleConversionOptions } from "./kindleConversion";

/** How books go to an e-reader: one set of choices for the send panel, a drag and the settings. */
export interface SendPrefs {
  convertToAzw3: boolean;
  preserveMetadata: boolean;
  organizeByAuthor: boolean;
  pdfAsEpub: boolean;
  compressImages: boolean;
}

export type PageNumbersMode = "auto" | "off" | "estimate";
/** What happens to a book dragged between the computer and a device. */
export type TransferMode = "ask" | "copy" | "move";

const PREFS_KEY = "lyceum-kindle-send-prefs";
const PAGE_NUMBERS_KEY = "lyceum-kindle-page-numbers";
const TRANSFER_KEY = "lyceum-device-transfer";

const DEFAULT_PREFS: SendPrefs = {
  convertToAzw3: true,
  preserveMetadata: true,
  organizeByAuthor: false,
  pdfAsEpub: false,
  compressImages: true,
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* The choice simply is not remembered. */
  }
}

export function loadSendPrefs(): SendPrefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(read(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
}
export const saveSendPrefs = (prefs: SendPrefs) => write(PREFS_KEY, JSON.stringify(prefs));

export function loadPageNumbers(): PageNumbersMode {
  const value = read(PAGE_NUMBERS_KEY);
  return value === "off" || value === "auto" ? value : "estimate";
}
export const savePageNumbers = (mode: PageNumbersMode) => write(PAGE_NUMBERS_KEY, mode);

export function loadTransferMode(): TransferMode {
  const value = read(TRANSFER_KEY);
  return value === "copy" || value === "move" ? value : "ask";
}
export const saveTransferMode = (mode: TransferMode) => write(TRANSFER_KEY, mode);

/** What a send over USB asks of the main process, from these choices. */
export function usbSendOptions(
  language: string,
  prefs: SendPrefs = loadSendPrefs(),
  pageNumbers: PageNumbersMode = loadPageNumbers(),
  conversion: ConversionOptions = loadKindleConversionOptions(),
) {
  return {
    convertToAzw3: prefs.convertToAzw3,
    preserveMetadata: prefs.preserveMetadata,
    organizeByAuthor: prefs.organizeByAuthor,
    pageNumbers,
    conversionOptions: { ...conversion, ...selectedEngine(), labelLanguage: language },
  };
}

/** Lyceum writes in the files of a device it sees as a disk or a mounted one; Windows gives the others no path. */
export const isEditableBook = (fileHash: string) => !fileHash.startsWith("mtp:") && !isAccountBook(fileHash);

/** Books of a device are not in the library: their hash says where they came from. */
export const isDeviceBook = (fileHash: string) => fileHash.startsWith("usb:") || fileHash.startsWith("mtp:") || isAccountBook(fileHash);
