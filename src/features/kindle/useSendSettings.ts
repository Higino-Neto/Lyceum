import { useState } from "react";
import type { ConversionOptions } from "../../contexts/ConversionQueueContext";
import { loadPageNumbers, loadSendPrefs, savePageNumbers, saveSendPrefs, type PageNumbersMode, type SendPrefs } from "./deviceSending";
import { loadKindleConversionOptions, saveKindleConversionOptions } from "./kindleConversion";

/** The choices for sending books to an e-reader; every change is kept. */
export function useSendSettings() {
  const [prefs, setPrefsState] = useState(loadSendPrefs);
  const [pageNumbers, setPageNumbersState] = useState(loadPageNumbers);
  const [conversionOptions, setConversionState] = useState(loadKindleConversionOptions);

  const setPrefs = (patch: Partial<SendPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefsState(next);
    saveSendPrefs(next);
  };
  const setPageNumbers = (next: PageNumbersMode) => {
    setPageNumbersState(next);
    savePageNumbers(next);
  };
  const setConversionOptions = (patch: Partial<ConversionOptions>) => {
    const next = { ...conversionOptions, ...patch };
    setConversionState(next);
    saveKindleConversionOptions(next);
  };
  return { prefs, setPrefs, pageNumbers, setPageNumbers, conversionOptions, setConversionOptions };
}
export type SendSettings = ReturnType<typeof useSendSettings>;
