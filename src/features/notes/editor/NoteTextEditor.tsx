import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { Annotation, Compartment, EditorState, Prec } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder as placeholderText } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { citationsAlone, continueList, deleteHidden, insertCitation, toggleInline, toggleList } from "./commands";
import { livePreview, quotationHost, type QuotationHost } from "./livePreview";
import "./editor.css";

/** `[[text` before the caret: a link being typed, and where to offer notes for it. */
export interface LinkDraft {
  query: string;
  from: number;
  to: number;
  left: number;
  bottom: number;
}

export interface NoteTextHandle {
  focus(at?: "start" | "end"): void;
  toggle(format: "bold" | "italic" | "list"): void;
  /** Quotes a passage after the paragraph under a point of the screen or, without one, of the caret. */
  quote(id: string, point?: { x: number; y: number }): void;
  replace(from: number, to: number, text: string): void;
}

interface NoteTextEditorProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  quotations: QuotationHost;
  /** The caret goes past the first line. */
  onLeaveUp?: () => void;
  onLinkDraft?: (draft: LinkDraft | null) => void;
  /** Keys for the list of notes offered while a link is typed; true when used. */
  onDraftKey?: (key: "ArrowDown" | "ArrowUp" | "Enter" | "Tab" | "Escape") => boolean;
  onOpenLink?: (title: string) => void;
}

const fromOutside = Annotation.define<boolean>();

function linkDraft(view: EditorView): LinkDraft | null {
  const { main } = view.state.selection;
  if (!main.empty || !view.hasFocus) return null;
  const line = view.state.doc.lineAt(main.head);
  const before = line.text.slice(0, main.head - line.from);
  const open = before.lastIndexOf("[[");
  if (open < 0 || before.length - open > 82 || before.slice(open).includes("]]") || line.text.slice(before.length).startsWith("]]")) return null;
  const coords = view.coordsAtPos(line.from + open);
  return coords && { query: before.slice(open + 2), from: line.from + open, to: main.head, left: coords.left, bottom: coords.bottom };
}

/** Where a note is written. It holds plain Markdown and shows it as it reads. */
export const NoteTextEditor = forwardRef<NoteTextHandle, NoteTextEditorProps>(function NoteTextEditor({ value, onChange, label, placeholder, quotations, ...events }, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef({ value, onChange, ...events });
  latest.current = { value, onChange, ...events };
  const quotes = useRef(new Compartment());
  const first = useRef({ value, label, placeholder, quotations });

  useLayoutEffect(() => {
    const { value: text, label: name, placeholder: hint, quotations: host } = first.current;
    const draftKey = (key: Parameters<NonNullable<NoteTextEditorProps["onDraftKey"]>>[0]) => () => latest.current.onDraftKey?.(key) ?? false;
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          placeholderText(hint),
          EditorView.contentAttributes.of({ "aria-label": name, spellcheck: "true" }),
          quotes.current.of(quotationHost.of(host)),
          livePreview,
          citationsAlone,
          Prec.highest(keymap.of([
            ...(["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"] as const).map((key) => ({ key, run: draftKey(key) })),
          ])),
          Prec.high(keymap.of([
            { key: "Mod-b", run: toggleInline("bold") },
            { key: "Mod-i", run: toggleInline("italic") },
            { key: "Mod-Shift-8", run: toggleList },
            { key: "Enter", run: continueList },
            { key: "Backspace", run: deleteHidden },
            {
              key: "ArrowUp",
              run: (target) => {
                const { main } = target.state.selection;
                const { onLeaveUp } = latest.current;
                if (!onLeaveUp || !main.empty || target.moveVertically(main, false).head !== main.head && target.state.doc.lineAt(main.head).number > 1) return false;
                const here = target.coordsAtPos(main.head);
                const top = target.coordsAtPos(0);
                if (here && top && here.top - top.top > 4) return false;
                onLeaveUp();
                return true;
              },
            },
          ])),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(fromOutside))) {
              latest.current.onChange(update.state.doc.toString());
            }
            if (update.docChanged || update.selectionSet || update.focusChanged) {
              const target = update.view;
              // Places can only be measured after the update.
              target.requestMeasure({ read: () => linkDraft(target), write: (draft) => latest.current.onLinkDraft?.(draft) });
            }
          }),
          EditorView.domEventHandlers({
            click: (event) => {
              const link = (event.target as HTMLElement).closest<HTMLElement>("[data-link]");
              if (!link?.dataset.link || !latest.current.onOpenLink) return false;
              latest.current.onOpenLink(link.dataset.link);
              return true;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  // A change made elsewhere: the reader, an undo.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: fromOutside.of(true) });
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: quotes.current.reconfigure(quotationHost.of(quotations)) });
  }, [quotations]);

  useImperativeHandle(ref, () => ({
    focus(at) {
      const view = viewRef.current;
      if (!view) return;
      // Without the scroll of the browser, which knows nothing of the wall.
      view.contentDOM.focus({ preventScroll: true });
      if (at) view.dispatch({ selection: { anchor: at === "start" ? 0 : view.state.doc.length } });
    },
    toggle(format) {
      const view = viewRef.current;
      if (!view) return;
      (format === "list" ? toggleList : toggleInline(format))(view);
      view.contentDOM.focus({ preventScroll: true });
    },
    quote(id, point) {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch(insertCitation(view.state, id, point ? view.posAtCoords(point, false) : undefined));
      view.contentDOM.focus({ preventScroll: true });
    },
    replace(from, to, text) {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input" });
      view.contentDOM.focus({ preventScroll: true });
    },
  }), []);

  return <div ref={hostRef} className="note-editor" />;
});
