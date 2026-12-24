import { useCallback, useEffect, useState } from "react";
import { isLightPaper, paperColors, type PagePaper } from "../../../../core/page-reader/look";
import { CMD_SET_PAPER } from "../pdf-reader/pdfBridgeProtocol";
import { loadDefaultPdfPaper, loadPdfPaper, saveDefaultPdfPaper, savePdfPaper } from "./pageReaderStorage";

/** The colour laid over the pages of a PDF. `fileHash` is null for other books. */
export function usePdfPaper(fileHash: string | null, post: (type: string, payload?: Record<string, unknown>) => void) {
  const [paper, setPaper] = useState<PagePaper>(() => (fileHash ? loadPdfPaper(fileHash) : "white"));
  const [byDefault, setByDefault] = useState(loadDefaultPdfPaper);

  const syncPaper = useCallback(() => {
    if (!fileHash) return;
    const color = paperColors(paper).paper;
    post(CMD_SET_PAPER, { color: paper === "white" ? null : color, dark: !isLightPaper(color) });
  }, [fileHash, paper, post]);
  useEffect(() => {
    syncPaper();
  }, [syncPaper]);

  const onPaper = useCallback((next: PagePaper) => {
    if (fileHash) savePdfPaper(fileHash, next);
    setPaper(next);
  }, [fileHash]);
  const onMakeDefault = useCallback(() => {
    saveDefaultPdfPaper(paper);
    setByDefault(paper);
  }, [paper]);

  return { paper, onPaper, isDefault: paper === byDefault, onMakeDefault, syncPaper };
}
