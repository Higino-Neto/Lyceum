import { Facet, RangeSetBuilder, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { citedIn } from "../../../core/notes";
import { inlineSpans, lineBlock } from "./inline";

export interface QuotedPassage {
  text: string;
  /** The book and the page. */
  from: string;
}

export interface QuotationHost {
  find(id: string): QuotedPassage | undefined;
  read(id: string): void;
  readLabel: string;
  removeLabel: string;
}

const NO_HOST: QuotationHost = { find: () => undefined, read: () => undefined, readLabel: "", removeLabel: "" };

/** Who knows the passages quoted. A new host draws them again. */
export const quotationHost = Facet.define<QuotationHost, QuotationHost>({ combine: (values) => values[0] ?? NO_HOST });

/** `**|**` or `*|*`: a format turned on before anything is typed in it. */
export function emptyPair(state: EditorState): { from: number; to: number } | null {
  const { main } = state.selection;
  if (!main.empty) return null;
  const at = main.head;
  for (const length of [2, 1]) {
    const mark = "*".repeat(length);
    const around = state.sliceDoc(Math.max(0, at - length - 1), at + length + 1);
    if (state.sliceDoc(at - length, at) !== mark || state.sliceDoc(at, at + length) !== mark) continue;
    if ((around.match(/\*/g) ?? []).length === length * 2) return { from: at - length, to: at + length };
  }
  return null;
}

const ICONS = {
  read: "M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
  remove: "M18 6 6 18M6 6l12 12",
};

function iconButton(path: string, label: string, onPress: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  button.append(svg);
  // The caret stays where it was.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onPress();
  });
  return button;
}

class Quotation extends WidgetType {
  private readonly passage: QuotedPassage | undefined;

  constructor(private readonly id: string, private readonly host: QuotationHost) {
    super();
    this.passage = host.find(id);
  }

  override eq(other: Quotation) {
    return other.id === this.id && other.passage?.text === this.passage?.text && other.passage?.from === this.passage?.from &&
      other.host.readLabel === this.host.readLabel;
  }

  override toDOM(view: EditorView) {
    // A margin would not be measured by the editor: the room is inside.
    const room = document.createElement("div");
    room.className = "note-quote-room";
    const quote = document.createElement("blockquote");
    quote.className = "note-quote";
    quote.dataset.quote = this.id;
    const text = document.createElement("p");
    text.textContent = this.passage?.text ?? "…";
    const foot = document.createElement("footer");
    const from = document.createElement("span");
    from.textContent = this.passage?.from ?? "";
    foot.append(from);
    if (this.passage) foot.append(iconButton(ICONS.read, this.host.readLabel, () => view.state.facet(quotationHost).read(this.id)));
    foot.append(iconButton(ICONS.remove, this.host.removeLabel, () => {
      const line = view.state.doc.lineAt(view.posAtDOM(room));
      if (citedIn(line.text) !== this.id) return;
      const last = line.to === view.state.doc.length;
      view.dispatch({ changes: { from: last ? Math.max(0, line.from - 1) : line.from, to: last ? line.to : line.to + 1 }, userEvent: "delete" });
      view.focus();
    }));
    quote.append(text, foot);
    room.append(quote);
    return room;
  }

  override ignoreEvent() {
    return true;
  }
}

class Bullet extends WidgetType {
  override eq() {
    return true;
  }

  override toDOM() {
    const bullet = document.createElement("span");
    bullet.className = "note-bullet";
    bullet.textContent = "•";
    return bullet;
  }
}

const HIDDEN = Decoration.replace({});
const BULLET = Decoration.replace({ widget: new Bullet() });
const TEXT = {
  bold: Decoration.mark({ class: "note-bold" }),
  italic: Decoration.mark({ class: "note-italic" }),
  code: Decoration.mark({ class: "note-code" }),
};

interface Preview {
  drawn: DecorationSet;
  /** What the caret goes over in one step. */
  hidden: DecorationSet;
}

function preview(state: EditorState): Preview {
  const drawn: { from: number; to: number; value: Decoration }[] = [];
  const hidden = new RangeSetBuilder<Decoration>();
  const hides: { from: number; to: number }[] = [];
  const hide = (from: number, to: number, value = HIDDEN) => {
    if (to <= from) return;
    drawn.push({ from, to, value });
    hides.push({ from, to });
  };
  const host = state.facet(quotationHost);
  const pair = emptyPair(state);

  for (let number = 1; number <= state.doc.lines; number += 1) {
    const { from, to, text } = state.doc.line(number);
    const cited = citedIn(text);
    if (cited !== null) {
      drawn.push({ from, to, value: Decoration.replace({ widget: new Quotation(cited, host), block: true }) });
      hides.push({ from, to });
      continue;
    }
    const { kind, indent, marker } = lineBlock(text);
    if (kind !== "text") {
      const level = kind === "heading" ? Math.min(3, text.trim().search(/[^#]/)) : 0;
      drawn.push({ from, to: from, value: Decoration.line({ class: `note-${kind}${level ? ` note-heading-${level}` : ""}`, attributes: { style: `--indent: ${Math.floor(indent / 2)}` } }) });
      if (kind === "bullet") hide(from, from + marker, BULLET);
      else if (kind !== "number") hide(from, from + marker);
    }
    for (const span of inlineSpans(text, from)) {
      const inside = { from: span.from + span.open, to: span.to - span.close };
      hide(span.from, inside.from);
      hide(inside.to, span.to);
      const value = span.type === "link"
        ? Decoration.mark({ class: "note-link", attributes: { "data-link": /^\[\[([^|\]]+)/.exec(state.sliceDoc(span.from, span.to))?.[1]?.trim() ?? "" } })
        : TEXT[span.type];
      drawn.push({ ...inside, value });
    }
    if (pair && pair.from >= from && pair.to <= to) {
      const middle = (pair.from + pair.to) / 2;
      hide(pair.from, middle);
      hide(middle, pair.to);
    }
  }
  hides.sort((a, b) => a.from - b.from || a.to - b.to);
  for (const range of hides) hidden.add(range.from, range.to, HIDDEN);
  return {
    drawn: Decoration.set(drawn.map(({ from, to, value }) => value.range(from, to)), true),
    hidden: hidden.finish(),
  };
}

const previewField = StateField.define<Preview>({
  create: preview,
  update(value, transaction) {
    const changed = transaction.docChanged || transaction.startState.facet(quotationHost) !== transaction.state.facet(quotationHost);
    const pairMoved = transaction.selection !== undefined && (emptyPair(transaction.startState) !== null || emptyPair(transaction.state) !== null);
    return changed || pairMoved ? preview(transaction.state) : value;
  },
  provide: (field) => [
    EditorView.decorations.from(field, ({ drawn }) => drawn),
    EditorView.atomicRanges.of((view) => view.state.field(field).hidden),
  ],
});

/** A format turned on and left without a letter leaves nothing behind. */
const dropEmptyPair = ViewPlugin.define((view) => {
  let pair = emptyPair(view.state);
  return {
    update({ state, docChanged, selectionSet }) {
      const now = emptyPair(state);
      const left = !docChanged && selectionSet && pair !== null && now === null ? pair : null;
      pair = now;
      if (left) queueMicrotask(() => {
        if (/^\*+$/.test(view.state.sliceDoc(left.from, left.to))) view.dispatch({ changes: left });
      });
    },
  };
});

/**
 * Beside a hidden mark, one place on the screen is several in the text, and the
 * browser cannot tell which. What is typed goes where the caret was left.
 */
const typeAtCaret = EditorView.inputHandler.of((view, from, to, text) => {
  const { main } = view.state.selection;
  if (!main.empty || from !== to || from === main.head) return false;
  const [start, end] = [Math.min(from, main.head), Math.max(from, main.head)];
  let covered = start;
  view.state.field(previewField).hidden.between(start, end, (hiddenFrom, hiddenTo) => {
    if (hiddenFrom <= covered) covered = Math.max(covered, hiddenTo);
  });
  if (covered < end) return false;
  view.dispatch({ changes: { from: main.head, insert: text }, selection: { anchor: main.head + text.length }, userEvent: "input.type", scrollIntoView: true });
  return true;
});

/** Markdown shown as it reads: the marks are in the text, but only what they do is seen. */
export const livePreview: Extension = [previewField, dropEmptyPair, typeAtCaret];
