// What a copy of the document needs: see CMD_COLLECT_COPY in the contract.
import { CMD_COLLECT_COPY, EVT_COPY_COLLECTED, isCollectCopyCommand } from "../../lyceum-core.mjs";
import { findPassageRects, layPage } from "./passages.mjs";

/** PDF.js draws this around each page, and stored boxes were measured with it. */
const BORDER = 9;
/** A mark may go on through this many pages. */
const PAGES_OF_MARK = 4;

/** Boxes of a scan, whose words cannot be found: taken out of the border. */
async function withoutBorder(pdfDocument, rects) {
  const inner = [];
  for (const rect of rects) {
    if (rect.page > pdfDocument.numPages) continue;
    const { width, height } = (await pdfDocument.getPage(rect.page)).getViewport({ scale: 1.3 });
    const x = value => (value * (width + BORDER * 2) - BORDER) / width;
    const y = value => (value * (height + BORDER * 2) - BORDER) / height;
    inner.push({
      page: rect.page,
      left: x(rect.left),
      top: y(rect.top),
      width: x(rect.left + rect.width) - x(rect.left),
      height: y(rect.top + rect.height) - y(rect.top),
    });
  }
  return inner;
}

export function installCopyFeature({ bus, app }) {
  bus.onCommand(CMD_COLLECT_COPY, async data => {
    if (!isCollectCopyCommand(data)) return;
    const { pdfDocument } = app;
    const laid = new Map();
    const marks = [];
    let bytes = null;
    try {
      // In the order of the pages, so few are laid out at the same time.
      const order = data.marks.map((mark, index) => ({ mark, index })).sort((a, b) => a.mark.page - b.mark.page);
      for (const { mark, index } of order) {
        for (const [number, page] of laid) {
          if (number >= mark.page) continue;
          page.remove();
          laid.delete(number);
        }
        const last = Math.min(pdfDocument.numPages, mark.page + PAGES_OF_MARK - 1);
        let top = mark.top;
        const find = () => findPassageRects({ id: String(index), find: { ...mark, top } }, number => laid.get(number) ?? null);
        let rects = [];
        for (let number = mark.page; number <= last; number += 1) {
          if (!laid.has(number)) laid.set(number, await layPage(pdfDocument, number));
          if (number === mark.page && mark.rects.length > 0) {
            const page = laid.get(number);
            top = mark.rects[0].top * page.pageElement.offsetHeight / page.scale;
          }
          const longer = find();
          if (longer.length === 0 || (rects.length > 0 && longer.length === rects.length)) break;
          rects = longer;
          // Not to the foot of the page: it does not go on.
          if (rects.at(-1).top + rects.at(-1).height < 0.75) break;
          laid.get(mark.page).found.clear();
        }
        marks[index] = rects.length > 0 ? rects : await withoutBorder(pdfDocument, mark.rects);
      }
      if (data.edits) {
        await app.__lyceumDrafts?.prepare();
        bytes = await pdfDocument.saveDocument();
      }
    } catch (error) {
      console.warn("[lyceum-copy] not everything was collected:", error);
    } finally {
      for (const page of laid.values()) page.remove();
    }
    bus.emit(EVT_COPY_COLLECTED, { id: data.id, marks: data.marks.map((_, index) => marks[index] ?? []), bytes });
  });
}
