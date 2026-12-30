import { EditorSelection, EditorState, type ChangeSpec, type Extension, type StateCommand, type Text } from "@codemirror/state";
import { citationLine, citedIn } from "../../../core/notes";
import { inlineSpans, lineBlock, type InlineSpan } from "./inline";

/** Changes as somebody typing, so that undo and saving see them. */
const INPUT = { userEvent: "input", scrollIntoView: true } as const;

const spansAt = (doc: Text, position: number): InlineSpan[] => {
  const line = doc.lineAt(position);
  return inlineSpans(line.text, line.from);
};

/** Makes the selected text bold or italic, or plain again. */
export function toggleInline(type: "bold" | "italic"): StateCommand {
  const mark = type === "bold" ? "**" : "*";
  return ({ state, dispatch }) => {
    const { main } = state.selection;
    if (main.empty) return toggleAtCaret(state, dispatch, type, mark);

    const changes: ChangeSpec[] = [];
    const parts: { from: number; to: number; spans: InlineSpan[] }[] = [];
    for (let position = main.from; position <= main.to;) {
      const line = state.doc.lineAt(position);
      const start = line.from + lineBlock(line.text).marker;
      let from = Math.max(main.from, start);
      let to = Math.min(main.to, line.to);
      while (from < to && /\s/.test(state.sliceDoc(from, from + 1))) from += 1;
      while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to -= 1;
      if (to > from && citedIn(line.text) === null) {
        parts.push({ from, to, spans: spansAt(state.doc, from).filter((span) => span.type === type && span.from < to && span.to > from) });
      }
      position = line.to + 1;
    }
    if (parts.length === 0) return false;
    const covered = parts.every(({ from, to, spans }) => spans.some((span) => span.from <= from && span.to >= to) ||
      spans.some((span) => span.from + span.open <= from && span.to - span.close >= to));
    for (const { from, to, spans } of parts) {
      for (const span of spans) {
        changes.push({ from: span.from, to: span.from + span.open }, { from: span.to - span.close, to: span.to });
      }
      if (!covered) {
        // A stretch only half selected becomes one with the rest.
        changes.push({ from: Math.min(from, ...spans.map((span) => span.from)), insert: mark }, { from: Math.max(to, ...spans.map((span) => span.to)), insert: mark });
      }
    }
    const set = state.changes(changes);
    dispatch(state.update({ changes: set, selection: EditorSelection.range(set.mapPos(main.from, 1), set.mapPos(main.to, -1)), ...INPUT }));
    return true;
  };
}

/** With nothing selected: what is typed next goes in or out of the format. */
const toggleAtCaret = (state: EditorState, dispatch: Parameters<StateCommand>[0]["dispatch"], type: "bold" | "italic", mark: string): boolean => {
  const at = state.selection.main.head;
  const line = state.doc.lineAt(at);
  if (citedIn(line.text) !== null) return false;
  if (state.sliceDoc(at - mark.length, at) === mark && state.sliceDoc(at, at + mark.length) === mark && !spansAt(state.doc, at).some((span) => span.from < at && span.to > at)) {
    dispatch(state.update({ changes: { from: at - mark.length, to: at + mark.length }, ...INPUT }));
    return true;
  }
  const inside = spansAt(state.doc, at).find((span) => span.type === type && span.from < at && span.to > at);
  if (inside && at === inside.to - inside.close) {
    dispatch(state.update({ selection: { anchor: inside.to }, scrollIntoView: true }));
    return true;
  }
  if (inside) {
    dispatch(state.update({ changes: [{ from: inside.from, to: inside.from + inside.open }, { from: inside.to - inside.close, to: inside.to }], ...INPUT }));
    return true;
  }
  dispatch(state.update({ changes: { from: at, insert: mark + mark }, selection: { anchor: at + mark.length }, ...INPUT }));
  return true;
};

/** Makes the lines touched a list, or text again. */
export const toggleList: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection;
  const lines = [];
  for (let position = main.from; position <= main.to;) {
    const line = state.doc.lineAt(position);
    if (citedIn(line.text) === null) lines.push(line);
    position = line.to + 1;
  }
  const written = lines.length > 1 ? lines.filter(({ text }) => text.trim()) : lines;
  if (written.length === 0) return false;
  const all = written.every(({ text }) => lineBlock(text).kind === "bullet");
  const changes = written.flatMap(({ from, text }) => {
    const { kind, indent, marker } = lineBlock(text);
    if (all) return [{ from: from + indent, to: from + marker }];
    if (kind === "bullet") return [];
    return [{ from: from + (kind === "text" ? 0 : indent), to: from + (kind === "number" ? marker : kind === "text" ? 0 : indent), insert: "- " }];
  });
  const set = state.changes(changes);
  dispatch(state.update({ changes: set, selection: state.selection.map(set, 1), ...INPUT }));
  return true;
};

/** Enter in a list makes the next item; in an empty item, it leaves the list. */
export const continueList: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  const { kind, indent, marker } = lineBlock(line.text);
  if (!main.empty || (kind !== "bullet" && kind !== "number") || main.head < line.from + marker) return false;
  if (!line.text.slice(marker).trim()) {
    dispatch(state.update({ changes: { from: line.from, to: line.to }, ...INPUT }));
    return true;
  }
  const prefix = line.text.slice(0, marker);
  const next = kind === "number" ? prefix.replace(/\d+/, (value) => String(Number(value) + 1)) : prefix;
  const insert = `\n${next.slice(0, indent)}${next.slice(indent)}`;
  dispatch(state.update({ changes: { from: main.head, insert }, selection: { anchor: main.head + insert.length }, ...INPUT }));
  return true;
};

/**
 * Backspace where the marks do not show: before the text of an item or a
 * heading it makes plain text of the line, and by a hidden mark it deletes the
 * letter the reader sees, never half of a pair.
 */
export const deleteHidden: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection;
  if (!main.empty) return false;
  const at = main.head;
  const line = state.doc.lineAt(at);
  const { kind, indent, marker } = lineBlock(line.text);
  if (kind !== "text" && kind !== "number" && at === line.from + marker) {
    dispatch(state.update({ changes: { from: line.from + indent, to: at }, ...INPUT }));
    return true;
  }
  if (at > line.from && state.sliceDoc(at - 2, at + 2) === "****") {
    dispatch(state.update({ changes: { from: at - 2, to: at + 2 }, ...INPUT }));
    return true;
  }
  const spans = inlineSpans(line.text, line.from);
  let target = at;
  for (let moved = true; moved;) {
    moved = false;
    for (const span of spans) {
      if (target === span.to) { target = span.to - span.close; moved = true; }
      else if (target === span.from + span.open) { target = span.from; moved = true; }
    }
  }
  if (target === at || target <= line.from + marker) return false;
  // The last letter takes its marks with it.
  let range = { from: target - 1, to: target };
  for (let around: InlineSpan | undefined = spans[0]; around;) {
    around = spans.find((span) => span.from + span.open === range.from && span.to - span.close === range.to);
    if (around) range = { from: around.from, to: around.to };
  }
  dispatch(state.update({ changes: range, selection: { anchor: range.from }, ...INPUT }));
  return true;
};

/** Puts a quotation after the paragraph of a position, and the caret in an empty line under it. */
export function insertCitation(state: EditorState, id: string, position = state.selection.main.head) {
  const line = state.doc.lineAt(Math.min(position, state.doc.length));
  const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
  const before = line.text.trim() ? "\n" : "";
  const roomAfter = next !== null && !next.text.trim();
  const insert = `${before}${citationLine(id)}${roomAfter ? "" : "\n"}`;
  const from = line.text.trim() ? line.to : line.from;
  return state.update({ changes: { from, to: line.to, insert }, selection: { anchor: from + insert.length + (roomAfter ? 1 : 0) }, ...INPUT });
}

const LOOSE_CITATION = /\{\{cite:[\w-]{1,80}\}\}/;

/** A quotation is always alone in its line, whatever is typed or joined around it. */
export const citationsAlone: Extension = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged) return transaction;
  const { newDoc } = transaction;
  const changes: ChangeSpec[] = [];
  const seen = new Set<number>();
  transaction.changes.iterChangedRanges((_a, _b, from, to) => {
    for (let position = from; position <= to;) {
      const line = newDoc.lineAt(position);
      const match = seen.has(line.number) ? null : LOOSE_CITATION.exec(line.text);
      seen.add(line.number);
      if (match) {
        const start = line.from + match.index;
        const end = start + match[0].length;
        if (line.text.slice(0, match.index).trim()) changes.push({ from: start, insert: "\n" });
        if (line.text.slice(match.index + match[0].length).trim()) changes.push({ from: end, insert: "\n" });
      }
      position = line.to + 1;
    }
  });
  return changes.length > 0 ? [transaction, { changes, sequential: true }] : transaction;
});
