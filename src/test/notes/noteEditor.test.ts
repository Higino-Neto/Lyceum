import { describe, expect, it } from "vitest";
import { EditorState, type StateCommand } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { inlineSpans, lineBlock } from "../../features/notes/editor/inline";
import { citationsAlone, continueList, deleteHidden, insertCitation, toggleInline, toggleList } from "../../features/notes/editor/commands";

/** `|` is the caret, or the two ends of the selection. */
function stateOf(text: string): EditorState {
  const anchor = text.indexOf("|");
  const head = text.lastIndexOf("|");
  return EditorState.create({ doc: text.replaceAll("|", ""), selection: { anchor, head: head === anchor ? anchor : head - 1 }, extensions: [citationsAlone, history()] });
}
function textOf(state: EditorState): string {
  const { from, to } = state.selection.main;
  const doc = state.doc.toString();
  return from === to ? `${doc.slice(0, from)}|${doc.slice(from)}` : `${doc.slice(0, from)}|${doc.slice(from, to)}|${doc.slice(to)}`;
}
function run(command: StateCommand, text: string): string {
  let state = stateOf(text);
  command({ state, dispatch: (transaction) => { state = transaction.state; } });
  return textOf(state);
}
const spans = (text: string) => inlineSpans(text).map(({ type, from, to, open, close }) => `${type}:${text.slice(from + open, to - close)}`);

describe("reading Markdown", () => {
  it("finds the formats and leaves the rest alone", () => {
    expect(spans("a **bold** and *it* `c*d*`")).toEqual(["bold:bold", "italic:it", "code:c*d*"]);
    expect(spans("***both*** __b__ _i_")).toEqual(["bold:*both*", "italic:both", "bold:b", "italic:i"]);
    expect(spans("*a **b** c*")).toEqual(["italic:a **b** c", "bold:b"]);
    expect(spans("2*3*4 snake_case_name ** no ** a * b * c")).toEqual([]);
    expect(spans("[[Entropy]] [[Entropy|it]] [[x|]]")).toEqual(["link:Entropy", "link:it", "link:x"]);
  });

  it("tells what a line is", () => {
    expect(lineBlock("- item")).toEqual({ kind: "bullet", indent: 0, marker: 2 });
    expect(lineBlock("  12. x")).toEqual({ kind: "number", indent: 2, marker: 6 });
    expect(lineBlock("## h").kind).toBe("heading");
    expect(["-item", "#tag", "—", "3.14"].map((text) => lineBlock(text).kind)).toEqual(["text", "text", "text", "text"]);
  });
});

describe("writing", () => {
  const bold = toggleInline("bold");
  const italic = toggleInline("italic");

  it("turns a selection bold and back", () => {
    expect(run(bold, "a |word| b")).toBe("a **|word|** b");
    expect(run(bold, "a **|word|** b")).toBe("a |word| b");
    expect(run(bold, "a| word |b")).toBe("a **|word|** b".replace("a **|", "a| **").replace("|** b", "** |b"));
    expect(run(bold, "**a|b**c|")).toBe("**a|bc|**");
    expect(run(italic, "**|x|**")).toBe("***|x|***");
  });

  it("formats each line of a selection by itself", () => {
    expect(run(bold, "|one\n\n- two|")).toBe("**|one**\n\n- **two|**");
    expect(run(bold, "**|one**\n- **two|**")).toBe("|one\n- two|");
  });

  it("turns a format on before typing, and off after", () => {
    expect(run(bold, "a |")).toBe("a **|**");
    expect(run(bold, "a **|**")).toBe("a |");
    expect(run(bold, "a **bo|**")).toBe("a **bo**|");
    expect(run(bold, "a **b|o**")).toBe("a b|o");
  });

  it("makes lists and leaves them", () => {
    expect(run(toggleList, "|one\n\ntwo|")).toBe("- |one\n\n- two|");
    expect(run(toggleList, "- on|e\n- two")).toBe("on|e\n- two");
    expect(run(toggleList, "|")).toBe("- |");
    expect(run(continueList, "- one|")).toBe("- one\n- |");
    expect(run(continueList, "  9. a|b")).toBe("  9. a\n  10. |b");
    expect(run(continueList, "- one\n- |")).toBe("- one\n|");
    expect(run(continueList, "plain|")).toBe("plain|");
  });

  it("deletes what is seen and never half of a pair", () => {
    expect(run(deleteHidden, "a **bold**|")).toBe("a **bol|**");
    expect(run(deleteHidden, "a **b**|")).toBe("a |");
    expect(run(deleteHidden, "a ***b***|")).toBe("a |");
    expect(run(deleteHidden, "ab**|bold**")).toBe("a|**bold**");
    expect(run(deleteHidden, "a **|**")).toBe("a |");
    expect(run(deleteHidden, "- |item")).toBe("|item");
    expect(run(deleteHidden, "plain|")).toBe("plain|");
  });

  it("quotes after the paragraph of the caret", () => {
    const cite = (text: string) => textOf(insertCitation(stateOf(text), "cite-1").state);
    expect(cite("on|e\ntwo")).toBe("one\n{{cite:cite-1}}\n|\ntwo");
    expect(cite("|")).toBe("{{cite:cite-1}}\n|");
    expect(cite("one|\n\ntwo")).toBe("one\n{{cite:cite-1}}\n|\ntwo");
  });

  it("keeps a quotation alone in its line", () => {
    const typed = stateOf("{{cite:cite-1}}|").update({ changes: { from: 15, insert: "a" }, selection: { anchor: 16 } }).state;
    expect(textOf(typed)).toBe("{{cite:cite-1}}\na|");
    const joined = stateOf("one\n|{{cite:cite-1}}").update({ changes: { from: 3, to: 4 } }).state;
    expect(joined.doc.toString()).toBe("one\n{{cite:cite-1}}");
  });

  it("undoes a format in one step", () => {
    let state = stateOf("a |word| b");
    const dispatch = (transaction: { state: EditorState }) => { state = transaction.state; };
    bold({ state, dispatch });
    undo({ state, dispatch });
    expect(state.doc.toString()).toBe("a word b");
  });
});
