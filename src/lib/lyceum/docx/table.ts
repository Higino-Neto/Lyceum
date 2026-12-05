import { attr, child, children } from "./xml";
import {
  mergeCell,
  mergePara,
  mergeRun,
  mergeTable,
  parseCellProps,
  parseRowProps,
  parseTableProps,
  styleChain,
  type Border,
  type CellProps,
  type ConditionalFormat,
  type ConditionalType,
  type ParaProps,
  type RowProps,
  type RunProps,
  type TableLook,
  type TableProps,
} from "./styles";
import { borderCss, emOf } from "./css";
import type { RenderScope, TableCellStyle } from "./context";
import { finalizeBlocks, renderNodes, type NodeHooks, type RawSpec } from "./render";
import { measureToPt, round } from "./units";

interface TableStyleInfo {
  tblPr: TableProps;
  trPr: RowProps;
  tcPr: CellProps;
  pPr: ParaProps;
  rPr: RunProps;
  conditional: Map<ConditionalType, ConditionalFormat>;
}

const CONDITION_ORDER: ConditionalType[] = [
  "wholeTable", "band1Vert", "band2Vert", "band1Horz", "band2Horz",
  "firstCol", "lastCol", "firstRow", "lastRow", "neCell", "nwCell", "seCell", "swCell",
];

function tableStyle(scope: RenderScope, styleId: string | undefined): TableStyleInfo {
  const info: TableStyleInfo = { tblPr: {}, trPr: {}, tcPr: {}, pPr: {}, rPr: {}, conditional: new Map() };
  for (const style of styleChain(scope.ctx.sheet, styleId)) {
    info.tblPr = mergeTable(info.tblPr, style.tblPr);
    info.trPr = { ...info.trPr, ...style.trPr };
    info.tcPr = mergeCell(info.tcPr, style.tcPr);
    info.pPr = mergePara(info.pPr, style.pPr);
    info.rPr = mergeRun(info.rPr, style.rPr);
    for (const [type, format] of style.conditional) {
      const existing = info.conditional.get(type);
      info.conditional.set(type, existing
        ? {
          pPr: mergePara(existing.pPr, format.pPr),
          rPr: mergeRun(existing.rPr, format.rPr),
          tblPr: mergeTable(existing.tblPr, format.tblPr),
          tcPr: mergeCell(existing.tcPr, format.tcPr),
        }
        : format);
    }
  }
  return info;
}

interface CellSlot {
  element: Element;
  props: CellProps;
  row: number;
  column: number;
  span: number;
  rowSpan: number;
  skip: boolean;
  spacer?: boolean;
}

interface RowInfo {
  element: Element;
  props: RowProps;
  cells: CellSlot[];
}

/** Rows and cells, including those wrapped in content controls. */
function rowElements(table: Element): Element[] {
  const rows: Element[] = [];
  const visit = (container: Element) => {
    for (const node of children(container)) {
      if (node.localName === "tr") rows.push(node);
      else if (node.localName === "sdt") visit(child(node, "sdtContent") ?? node);
      else if (node.localName === "customXml" || node.localName === "ins") visit(node);
    }
  };
  visit(table);
  return rows;
}

function cellElements(row: Element): Element[] {
  const cells: Element[] = [];
  const visit = (container: Element) => {
    for (const node of children(container)) {
      if (node.localName === "tc") cells.push(node);
      else if (node.localName === "sdt") visit(child(node, "sdtContent") ?? node);
      else if (node.localName === "customXml") visit(node);
    }
  };
  visit(row);
  return cells;
}

function conditionsFor(
  rowIndex: number,
  columnIndex: number,
  span: number,
  rowCount: number,
  columnCount: number,
  look: TableLook,
  headerRows: number,
  rowBand: number,
  colBand: number,
): ConditionalType[] {
  const result: ConditionalType[] = ["wholeTable"];
  const firstRow = look.firstRow && rowIndex < Math.max(1, headerRows);
  const lastRow = look.lastRow && rowIndex === rowCount - 1;
  const firstCol = look.firstColumn && columnIndex === 0;
  const lastCol = look.lastColumn && columnIndex + span >= columnCount;
  if (!look.noVBand && !firstCol && !lastCol) {
    const bandIndex = Math.floor((columnIndex - (look.firstColumn ? 1 : 0)) / Math.max(1, colBand));
    result.push(bandIndex % 2 === 0 ? "band1Vert" : "band2Vert");
  }
  if (!look.noHBand && !firstRow && !lastRow) {
    const bandIndex = Math.floor((rowIndex - (look.firstRow ? Math.max(1, headerRows) : 0)) / Math.max(1, rowBand));
    result.push(bandIndex % 2 === 0 ? "band1Horz" : "band2Horz");
  }
  if (firstCol) result.push("firstCol");
  if (lastCol) result.push("lastCol");
  if (firstRow) result.push("firstRow");
  if (lastRow) result.push("lastRow");
  if (firstRow && lastCol) result.push("neCell");
  if (firstRow && firstCol) result.push("nwCell");
  if (lastRow && lastCol) result.push("seCell");
  if (lastRow && firstCol) result.push("swCell");
  return CONDITION_ORDER.filter((type) => result.includes(type));
}

function widthPercent(valuePt: number, totalPt: number) {
  return `${round(Math.max(0.5, (valuePt / totalPt) * 100), 3)}%`;
}

export async function renderTable(table: Element, scope: RenderScope, hooks: NodeHooks): Promise<RawSpec> {
  const ctx = scope.ctx;
  ctx.stats.tables += 1;
  const tblPrElement = child(table, "tblPr");
  const direct = parseTableProps(tblPrElement, ctx.theme);
  const styleId = direct.styleId ?? ctx.sheet.defaultTableStyle;
  const style = tableStyle(scope, styleId);
  const props = mergeTable(style.tblPr, direct);
  const look: TableLook = props.look ?? { firstRow: true, lastRow: false, firstColumn: true, lastColumn: false, noHBand: false, noVBand: true };

  // Grid.
  const grid = children(child(table, "tblGrid"), "gridCol").map((col) => measureToPt(attr(col, "w")) ?? 0);
  const rows: RowInfo[] = rowElements(table).map((element) => ({
    element,
    props: { ...style.trPr, ...parseRowProps(child(element, "trPr")) },
    cells: [],
  }));
  let columnCount = grid.length;
  rows.forEach((row, rowIndex) => {
    let column = 0;
    if (row.props.gridBefore) {
      row.cells.push({ element: row.element, props: {}, row: rowIndex, column, span: row.props.gridBefore, rowSpan: 1, skip: false, spacer: true });
      column += row.props.gridBefore;
    }
    for (const cell of cellElements(row.element)) {
      const cellProps = parseCellProps(child(cell, "tcPr"), ctx.theme);
      // Legacy horizontal merges (hMerge) behave like gridSpan.
      if (cellProps.hMerge === "continue") {
        const previous = row.cells[row.cells.length - 1];
        if (previous) previous.span += cellProps.gridSpan ?? 1;
        column += cellProps.gridSpan ?? 1;
        continue;
      }
      const span = cellProps.gridSpan ?? 1;
      row.cells.push({ element: cell, props: cellProps, row: rowIndex, column, span, rowSpan: 1, skip: false });
      column += span;
    }
    if (row.props.gridAfter) {
      row.cells.push({ element: row.element, props: {}, row: rowIndex, column, span: row.props.gridAfter, rowSpan: 1, skip: false, spacer: true });
      column += row.props.gridAfter;
    }
    columnCount = Math.max(columnCount, column);
  });

  // Vertical merges → rowspan.
  rows.forEach((row, rowIndex) => {
    for (const cell of row.cells) {
      if (cell.props.vMerge !== "continue" || cell.spacer) continue;
      for (let above = rowIndex - 1; above >= 0; above -= 1) {
        const owner = rows[above]!.cells.find((candidate) => candidate.column === cell.column && !candidate.spacer);
        if (!owner) break;
        if (!owner.skip) {
          owner.rowSpan += 1;
          cell.skip = true;
          break;
        }
      }
    }
  });

  const headerRows = (() => {
    let count = 0;
    for (const row of rows) {
      if (row.props.header) count += 1;
      else break;
    }
    return count;
  })();

  // Widths.
  const gridTotal = grid.reduce((sum, value) => sum + value, 0);
  const available = scope.widthPt;
  let tableWidthPt: number | undefined;
  let tableWidthPercent: number | undefined;
  if (props.width?.type === "pct") tableWidthPercent = Math.min(100, props.width.value);
  else if (props.width?.type === "dxa" && props.width.value > 0) tableWidthPt = props.width.value;
  else if (gridTotal > 0) tableWidthPt = gridTotal;
  const widthPct = tableWidthPercent ?? (tableWidthPt ? Math.min(100, (tableWidthPt / available) * 100) : undefined);
  const effectiveWidthPt = widthPct ? (available * widthPct) / 100 : available;

  const tableDeclarations: string[] = ["border-collapse:collapse"];
  if (widthPct) tableDeclarations.push(`width:${round(widthPct, 3)}%`);
  if (grid.length && gridTotal > 0) tableDeclarations.push("table-layout:fixed");
  if (props.align === "center") tableDeclarations.push("margin-left:auto", "margin-right:auto");
  else if (props.align === "right" || props.align === "end") tableDeclarations.push("margin-left:auto", "margin-right:0");
  else if (props.indentPt && props.indentPt > 0) tableDeclarations.push(`margin-left:${round((props.indentPt / available) * 100, 3)}%`);
  if (props.shading) tableDeclarations.push(`background-color:${props.shading}`);
  if (props.cellSpacingPt) tableDeclarations.splice(0, 1, "border-collapse:separate", `border-spacing:${emOf(props.cellSpacingPt * 2, ctx.baseSizePt)}`);
  if (props.bidiVisual) tableDeclarations.push("direction:rtl");

  const tableBorders = props.borders ?? {};
  const defaultMargins = { topPt: 0, bottomPt: 0, leftPt: 5.4, rightPt: 5.4, ...props.cellMargins };
  const totalRows = rows.length;
  const noteKeys: string[] = [];
  const textParts: string[] = [];
  let hasImage = false;

  const rowHtml: string[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    if (row.props.hidden) continue;
    const cellsHtml: string[] = [];
    for (const cell of row.cells) {
      if (cell.skip) continue;
      if (cell.spacer) {
        cellsHtml.push(`<td class="docx-spacer"${cell.span > 1 ? ` colspan="${cell.span}"` : ""}></td>`);
        continue;
      }
      const conditions = conditionsFor(rowIndex, cell.column, cell.span, totalRows, columnCount, look, headerRows, props.rowBandSize ?? 1, props.colBandSize ?? 1);
      let conditionalCell: CellProps = { ...style.tcPr };
      let conditionalPara: ParaProps = { ...style.pPr };
      let conditionalRun: RunProps = { ...style.rPr };
      let conditionalTable: TableProps = {};
      for (const type of conditions) {
        const format = style.conditional.get(type);
        if (!format) continue;
        conditionalCell = mergeCell(conditionalCell, format.tcPr);
        conditionalPara = mergePara(conditionalPara, format.pPr);
        conditionalRun = mergeRun(conditionalRun, format.rPr);
        conditionalTable = mergeTable(conditionalTable, format.tblPr);
      }
      const cellProps = mergeCell(conditionalCell, cell.props);
      const isFirstRow = rowIndex === 0;
      const isLastRow = rowIndex + cell.rowSpan >= totalRows;
      const isFirstColumn = cell.column === 0;
      const isLastColumn = cell.column + cell.span >= columnCount;
      const regionBorders = { ...tableBorders, ...conditionalTable.borders };
      const edge = (side: "top" | "bottom" | "left" | "right"): Border | null | undefined => {
        const own = cellProps.borders?.[side];
        if (own !== undefined) return own;
        if (side === "top") return isFirstRow ? regionBorders.top : cellProps.borders?.insideH ?? regionBorders.insideH;
        if (side === "bottom") return isLastRow ? regionBorders.bottom : cellProps.borders?.insideH ?? regionBorders.insideH;
        if (side === "left") return isFirstColumn ? regionBorders.left : cellProps.borders?.insideV ?? regionBorders.insideV;
        return isLastColumn ? regionBorders.right : cellProps.borders?.insideV ?? regionBorders.insideV;
      };
      const declarations: string[] = [];
      for (const side of ["top", "bottom", "left", "right"] as const) {
        const css = borderCss(edge(side));
        if (css) declarations.push(`border-${side}:${css}`);
      }
      const margins = { ...defaultMargins, ...cellProps.margins };
      const padding = [margins.topPt, margins.rightPt, margins.bottomPt, margins.leftPt].map((value) => emOf(value ?? 0, ctx.baseSizePt));
      declarations.push(`padding:${padding.join(" ")}`);
      if (cellProps.shading) declarations.push(`background-color:${cellProps.shading}`);
      if (cellProps.vAlign === "center") declarations.push("vertical-align:middle");
      else if (cellProps.vAlign === "bottom") declarations.push("vertical-align:bottom");
      if (cellProps.noWrap) declarations.push("white-space:nowrap");
      const vertical = cellProps.textDirection === "btLr" || cellProps.textDirection === "tbRl" || cellProps.textDirection === "tbRlV";
      if (vertical) {
        declarations.push("writing-mode:vertical-rl");
        if (cellProps.textDirection === "btLr") declarations.push("transform:rotate(180deg)");
      }
      // Content width for images inside the cell.
      const cellWidthPt = grid.length
        ? grid.slice(cell.column, cell.column + cell.span).reduce((sum, value) => sum + value, 0) * (gridTotal ? effectiveWidthPt / gridTotal : 1)
        : effectiveWidthPt / Math.max(1, columnCount);
      const cellStyle: TableCellStyle = { pPr: conditionalPara, rPr: conditionalRun, tcPr: cellProps };
      const cellScope: RenderScope = {
        ...scope,
        cell: cellStyle,
        widthPt: Math.max(24, cellWidthPt - (margins.leftPt ?? 0) - (margins.rightPt ?? 0)),
      };
      const specs = await renderNodes(children(cell.element), cellScope, { sectionIndex: hooks.sectionIndex });
      const blocks = finalizeBlocks(specs, ctx, { keepTrailingSpace: true });
      for (const block of blocks) {
        noteKeys.push(...block.noteKeys);
        textParts.push(block.text);
        hasImage ||= block.hasImage;
      }
      const content = blocks.map((block) => block.html).join("") || "<p> </p>";
      const className = ctx.css.classFor(declarations);
      const span = cell.span > 1 ? ` colspan="${cell.span}"` : "";
      const rowSpan = cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : "";
      const tag = rowIndex < headerRows ? "th" : "td";
      const scopeAttribute = tag === "th" ? ' scope="col"' : "";
      cellsHtml.push(`<${tag}${className ? ` class="${className}"` : ""}${span}${rowSpan}${scopeAttribute}>${content}</${tag}>`);
    }
    const rowDeclarations: string[] = [];
    if (row.props.cantSplit) rowDeclarations.push("break-inside:avoid", "page-break-inside:avoid");
    if (row.props.heightPt && row.props.heightPt > 0) rowDeclarations.push(`height:${emOf(row.props.heightPt, ctx.baseSizePt)}`);
    const rowClass = ctx.css.classFor(rowDeclarations);
    rowHtml.push(`<tr${rowClass ? ` class="${rowClass}"` : ""}>${cellsHtml.join("")}</tr>`);
  }

  const colgroup = grid.length && gridTotal > 0
    ? `<colgroup>${grid.map((width) => `<col style="width:${widthPercent(width, gridTotal)}" />`).join("")}</colgroup>`
    : "";
  const visibleHeader = Math.min(headerRows, rowHtml.length);
  const head = visibleHeader ? `<thead>${rowHtml.slice(0, visibleHeader).join("")}</thead>` : "";
  const body = `<tbody>${rowHtml.slice(visibleHeader).join("")}</tbody>`;

  return {
    kind: "raw",
    build: (extraClass) => {
      const className = ["docx-table", ctx.css.classFor(tableDeclarations), extraClass].filter(Boolean).join(" ");
      return `<table class="${className}">${colgroup}${head}${body}</table>`;
    },
    marginSizePt: ctx.baseSizePt,
    text: textParts.join(" "),
    sectionIndex: hooks.sectionIndex ? hooks.sectionIndex() : scope.section.index,
    noteKeys,
    hasImage,
  };
}
