import { fireEvent, render as renderUi, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ComponentProps, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Panel from "../../pages/Library/components/BookDetailPanel";
import type { BookWithThumbnail } from "../../types/LibraryTypes";

/** The panel shows the book's notes count, which reads through React Query. */
function render(ui: ReactElement) {
  return renderUi(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
}

/** Keeps the selection, as the library does. */
function BookDetailPanel(props: ComponentProps<typeof Panel>) {
  const [selected, setSelected] = useState(props.selectedHashes ?? new Set((props.book.mergedBooks ?? [props.book]).map((file) => file.fileHash)));
  return (
    <Panel
      {...props}
      selectedHashes={selected}
      onToggleFile={(file) => setSelected((old) => new Set(old.has(file.fileHash) ? [...old].filter((hash) => hash !== file.fileHash) : [...old, file.fileHash]))}
    />
  );
}

function createBook(overrides: Partial<BookWithThumbnail> = {}): BookWithThumbnail {
  return {
    id: 1,
    title: "Preview Book.epub",
    filePath: "C:\\library\\Preview Book.epub",
    fileHash: "hash-epub",
    currentPage: 1,
    currentZoom: null,
    currentScroll: null,
    annotations: null,
    thumbnailPath: null,
    numPages: 120,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastOpenedAt: "2026-01-02T00:00:00.000Z",
    isSynced: 1,
    category: null,
    isFavorite: 0,
    rating: 0,
    notes: null,
    author: null,
    description: null,
    isbn: null,
    publisher: null,
    publishDate: null,
    fileSize: 1024,
    processingStatus: "completed",
    fileType: "epub",
    ...overrides,
  };
}

describe("BookDetailPanel", () => {
  const props = { onClose: vi.fn(), onOpenReader: vi.fn() };

  it("writes the status and the stars of a merged book once", async () => {
    window.api.updateReadingStatus = vi.fn().mockResolvedValue({ success: true });
    window.api.updateRating = vi.fn().mockResolvedValue({ success: true });
    const files = [createBook({ libraryBookId: "group", bookFiles: 2 }), createBook({ id: 2, fileHash: "hash-pdf", fileType: "pdf", libraryBookId: "group", bookFiles: 2 })];
    render(<BookDetailPanel {...props} book={{ ...files[0]!, mergedBooks: files }} onRefresh={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Lendo" }));
    await waitFor(() => expect(window.api.updateReadingStatus).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(screen.getByRole("slider", { name: "Nota" }), { key: "ArrowRight" });
    await waitFor(() => expect(window.api.updateRating).toHaveBeenCalledWith("hash-epub", 1));
  });

  it("shows the synopsis as text, and filters by a tag", () => {
    const onFilterFacet = vi.fn();
    render(<BookDetailPanel {...props} onRefresh={vi.fn()} onFilterFacet={onFilterFacet} book={createBook({ description: "<p>Um <b>deserto</b>.</p>", subject: "Romance, Areia" })} />);
    expect(screen.getByText("Um deserto.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Areia" }));
    expect(onFilterFacet).toHaveBeenCalledWith("tag", "Areia");
  });

  it("follows the formats selected in the library", () => {
    const files = [createBook({ libraryBookId: "group", bookFiles: 2 }), createBook({ id: 2, fileHash: "hash-pdf", fileType: "pdf", libraryBookId: "group", bookFiles: 2 })];
    render(<BookDetailPanel {...props} selectedHashes={new Set(["hash-pdf"])} onRefresh={vi.fn()} book={{ ...files[0]!, mergedBooks: files }} />);
    expect(screen.getByRole("button", { name: /^PDF/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^EPUB/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("acts on every format selected, and leaves out the ones taken off", () => {
    const files = [createBook({ libraryBookId: "group", bookFiles: 2 }), createBook({ id: 2, fileHash: "hash-pdf", fileType: "pdf", libraryBookId: "group", bookFiles: 2 })];
    const onSendToKindle = vi.fn();
    render(<BookDetailPanel {...props} onRefresh={vi.fn()} onSendToKindle={onSendToKindle} book={{ ...files[0]!, mergedBooks: files }} />);
    const send = () => {
      fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Enviar para o Kindle" }));
    };
    send();
    expect(onSendToKindle).toHaveBeenLastCalledWith(files);
    fireEvent.click(screen.getByRole("button", { name: /^EPUB/ }));
    send();
    expect(onSendToKindle).toHaveBeenLastCalledWith([files[1]]);
  });

  beforeEach(() => {
    Object.defineProperty(window, "api", {
      value: {
        getVocabularyStats: vi.fn().mockResolvedValue(null),
        getThumbnail: vi.fn().mockResolvedValue(null),
      },
      writable: true,
      configurable: true,
    });
  });

  it("opens the reading preview with the selected format variant", () => {
    const epubVariant = createBook();
    const pdfVariant = createBook({
      id: 2,
      title: "Preview Book.pdf",
      fileName: "Preview Book.pdf",
      filePath: "C:\\library\\Preview Book.pdf",
      fileHash: "hash-pdf",
      fileType: "pdf",
    });
    const onOpenPreview = vi.fn();

    render(
      <BookDetailPanel
        book={{ ...epubVariant, mergedBooks: [epubVariant, pdfVariant] }}
        onClose={vi.fn()}
        onOpenReader={vi.fn()}
        onOpenPreview={onOpenPreview}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^EPUB: / }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir prévia lateral" }));

    expect(onOpenPreview).toHaveBeenCalledWith(pdfVariant);
  });

  it("delegates conversion to the global conversion workspace", () => {
    const book = createBook();
    const onConvert = vi.fn();
    render(
      <BookDetailPanel
        book={book}
        onClose={vi.fn()}
        onOpenReader={vi.fn()}
        onConvert={onConvert}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Converter" }));

    expect(onConvert).toHaveBeenCalledWith([book]);
    expect(screen.queryByRole("dialog", { name: "Converter" })).not.toBeInTheDocument();
  });

  it("routes conversion and thumbnail regeneration to the selected merged variant", async () => {
    const epubVariant = createBook();
    const pdfVariant = createBook({
      id: 2,
      title: "Preview Book.pdf",
      fileName: "Preview Book.pdf",
      filePath: "C:\\library\\_Preview Book\\Preview Book.pdf",
      fileHash: "hash-pdf",
      fileType: "pdf",
    });
    const onConvert = vi.fn();
    const onRefresh = vi.fn();
    window.api.regenerateThumbnail = vi.fn().mockResolvedValue({ success: true });

    render(
      <BookDetailPanel
        book={{
          ...epubVariant,
          libraryBookId: "preview", bookFiles: 2,
          mergedBooks: [epubVariant, pdfVariant],
        }}
        onClose={vi.fn()}
        onOpenReader={vi.fn()}
        onConvert={onConvert}
        onRefresh={onRefresh}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^EPUB: / }));
    fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Converter" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Editar capa" })[0]!);
    fireEvent.click(screen.getByRole("menuitem", { name: "Usar a capa do arquivo" }));

    expect(onConvert).toHaveBeenCalledWith([pdfVariant]);
    await waitFor(() => {
      expect(window.api.regenerateThumbnail).toHaveBeenCalledWith("hash-pdf");
      expect(onRefresh).toHaveBeenCalledWith("hash-pdf");
    });
  });

  it("offers a non-destructive ungroup action for a merged book", async () => {
    const epubVariant = createBook();
    const pdfVariant = createBook({
      id: 2,
      fileHash: "hash-pdf",
      filePath: "C:\\library\\_Preview Book\\Preview Book.pdf",
      fileType: "pdf",
    });
    const mergedBook = {
      ...epubVariant,
      libraryBookId: "preview", bookFiles: 2,
      mergedBooks: [epubVariant, pdfVariant],
    };
    const onSeparate = vi.fn().mockResolvedValue(true);

    render(
      <BookDetailPanel
        book={mergedBook}
        onClose={vi.fn()}
        onOpenReader={vi.fn()}
        onSeparate={onSeparate}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Desagrupar todos os formatos" }));
    expect(onSeparate).toHaveBeenCalledWith([epubVariant, pdfVariant]);
  });

  it("writes title metadata and renames the physical file", async () => {
    window.api.saveMetadata = vi.fn().mockResolvedValue({ batchId: "1", items: [{ from: "hash-epub", fileHash: "next-hash", outcome: "written", warnings: [] }] });
    window.api.renameBook = vi.fn().mockResolvedValue({ success: true });
    const onRefresh = vi.fn();
    render(
      <BookDetailPanel book={createBook()} onClose={vi.fn()} onOpenReader={vi.fn()} onRefresh={onRefresh} />,
    );

    fireEvent.click(screen.getByTitle("Editar título"));
    fireEvent.change(screen.getByDisplayValue("Preview Book"), { target: { value: "Novo Nome" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => {
      expect(window.api.saveMetadata).toHaveBeenCalledWith([{ fileHash: "hash-epub", patch: { title: "Novo Nome" } }]);
      expect(window.api.renameBook).toHaveBeenCalledWith("next-hash", "Novo Nome", "");
      expect(onRefresh).toHaveBeenCalledWith("next-hash");
    });
  });

  it("separates one format from a merged book without deleting its file", async () => {
    const first = createBook({ libraryBookId: "group", bookFiles: 2 });
    const second = createBook({ id: 2, fileHash: "hash-pdf", fileType: "pdf", title: "Preview Book.pdf", libraryBookId: "group", bookFiles: 2 });
    const onSeparate = vi.fn().mockResolvedValue(true);
    const onDelete = vi.fn();
    render(
      <BookDetailPanel
        book={{ ...first, mergedBooks: [first, second] }}
        onClose={vi.fn()}
        onOpenReader={vi.fn()}
        onRefresh={vi.fn()}
        onDelete={onDelete}
        onSeparate={onSeparate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^PDF: / }));
    fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Separar EPUB deste livro" }));
    await waitFor(() => expect(onSeparate).toHaveBeenCalledWith([first]));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("removing a format of a merged book really removes that file, never silently ungroups it", async () => {
    const first = createBook({ libraryBookId: "group", bookFiles: 2 });
    const second = createBook({ id: 2, fileHash: "hash-pdf", fileType: "pdf", title: "Preview Book.pdf", libraryBookId: "group", bookFiles: 2 });
    const onSeparate = vi.fn();
    window.api.deleteBook = vi.fn().mockResolvedValue({ success: true });
    render(
      <BookDetailPanel
        book={{ ...first, mergedBooks: [first, second] }}
        onClose={vi.fn()}
        onOpenReader={vi.fn()}
        onRefresh={vi.fn()}
        onDelete={vi.fn()}
        onSeparate={onSeparate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^PDF: / }));
    fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remover EPUB" }));
    expect(screen.getByText(/mandar o arquivo para a lixeira/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));

    await waitFor(() => expect(window.api.deleteBook).toHaveBeenCalledWith("hash-epub", false));
    expect(onSeparate).not.toHaveBeenCalled();
  });
});
