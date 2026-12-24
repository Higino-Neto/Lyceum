import { useCallback, useEffect, useState } from "react";
import { isLightPaper, paperColors, type PagePaper } from "../../../../core/page-reader/look";
import { CMD_SET_PAPER } from "../pdf-reader/pdfBridgeProtocol";
import { loadMarksLayer } from "../../../../features/reader-tabs/bookIdentity";
import { hasPdfPaper, keepPdfPaper, loadDefaultPdfPaper, loadPdfPaper, saveDefaultPdfPaper, savePdfPaper } from "./pageReaderStorage";

/** The colour laid over the pages of a PDF. `fileHash` is null for other books. */
export function usePdfPaper(fileHash: string | null, post: (type: string, payload?: Record<string, unknown>) => void, ofFile: { printed: string | null; tint: string | null }, choosing: boolean) {
  const filePaper = ofFile.printed ?? ofFile.tint;
  const [paper, setPaper] = useState<PagePaper>(() => (fileHash ? loadPdfPaper(fileHash) : "white"));
  /** Until one is chosen, a file saved with a paper keeps it. */
  const [chosen, setChosen] = useState(() => (fileHash ? hasPdfPaper(fileHash) : false));
  const [byDefault, setByDefault] = useState(loadDefaultPdfPaper);

  const syncPaper = useCallback(() => {
    if (!fileHash) return;
    const color = paperColors(paper).paper;
    post(CMD_SET_PAPER, { color: paper === "white" ? null : color, dark: !isLightPaper(color), printed: !chosen, choosing, marksLayer: loadMarksLayer(fileHash) });
  }, [choosing, chosen, fileHash, paper, post]);
  useEffect(() => {
    syncPaper();
  }, [syncPaper]);

  const onPaper = useCallback((next: PagePaper) => {
    if (fileHash) savePdfPaper(fileHash, next);
    setPaper(next);
    setChosen(true);
  }, [fileHash]);
  const onFilePaper = useCallback(() => {
    if (fileHash) keepPdfPaper(fileHash);
    setPaper("white");
    setChosen(false);
  }, [fileHash]);
  const keepsPrinted = !chosen && filePaper !== null;
  const onMakeDefault = useCallback(() => {
    if (keepsPrinted) return;
    saveDefaultPdfPaper(paper);
    setByDefault(paper);
  }, [keepsPrinted, paper]);

  return { paper: keepsPrinted ? filePaper as PagePaper : paper, keepsPrinted, filePaper: filePaper as PagePaper | null, onFilePaper, onPaper, isDefault: paper === byDefault, onMakeDefault, syncPaper };
}
