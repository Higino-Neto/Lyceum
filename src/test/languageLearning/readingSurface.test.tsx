import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { analyzeDocument, OccurrenceIndex } from "../../core/language-learning";
import { getLanguageModule } from "../../core/language-learning/languages/registry";
import { DEFAULT_LEARNING_SETTINGS } from "../../features/language-learning/settings";
import { ReadingSurface } from "../../pages/ReadingPage/components/lyceum-reader/ReadingSurface";

function renderSurface() {
  const document = analyzeDocument({
    documentId: "d",
    title: "Livre",
    language: "fr",
    chapters: [{ id: "c1", href: "c1.xhtml", title: "Livre", blocks: [{ kind: "paragraph", text: "Le chat dort dans la maison. Il fait beau aujourd'hui." }] }],
  }, getLanguageModule("fr"));
  const onWordClick = vi.fn();
  const utils = render(
    <ReadingSurface
      document={document}
      index={new OccurrenceIndex(document)}
      chapterIndex={0}
      formStates={[]}
      settings={DEFAULT_LEARNING_SETTINGS}
      decorations={{ selectedOrdinal: null, relatedLexeme: null, expressionOrdinals: [], selectedSentenceId: null, speakingSentenceId: null, speakingOrdinal: null, grammarRoles: new Map(), annotatedIds: new Set() }}
      scrollTarget={null}
      initialBlockId={null}
      onWordClick={onWordClick}
      onWordContextMenu={vi.fn()}
      onSentenceClick={vi.fn()}
      onRangeSelect={vi.fn()}
      onBackgroundClick={vi.fn()}
      onPosition={vi.fn()}
    />,
  );
  const word = utils.container.querySelector<HTMLElement>(".lx-w")!;
  return { onWordClick, word };
}

describe("reading surface", () => {
  it("inspects a word on click", () => {
    const { onWordClick, word } = renderSurface();
    fireEvent.click(word);
    expect(onWordClick).toHaveBeenCalledWith(Number(word.dataset.o), { alt: false, ctrl: false });
  });
});
