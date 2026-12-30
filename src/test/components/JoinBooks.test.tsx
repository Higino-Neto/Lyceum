import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Toaster } from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MetadataEditor from "../../features/library/metadata-editor/MetadataEditor";
import DuplicateFinderDialog from "../../pages/Library/components/DuplicateFinderDialog";
import type { BookWithThumbnail, DocumentRecord } from "../../types/LibraryTypes";

vi.mock("../../features/reading-log/useLoggedBooks", async (original) => ({
  ...await original<object>(),
  useLoggedBooks: () => ({ books: [], files: [], external: [], linked: [], totals: new Map(), isLoading: false, refresh: vi.fn() }),
}));

vi.mock("../../features/feature-flags/betaFeatures", () => ({ useBetaFeature: () => false }));

let id = 0;
const file = (fileHash: string, title: string, extra: Partial<DocumentRecord> = {}) => ({
  id: id += 1, fileHash, title, author: "Ana Souza", filePath: `/library/${fileHash}.epub`, fileName: `${fileHash}.epub`, fileType: "epub",
  fileSize: 2_097_152, numPages: 90, currentPage: 1, rating: 0, libraryBookId: `book-${fileHash}`, bookFiles: 1, logIds: [], thumbnailPath: null, ...extra,
}) as unknown as DocumentRecord;
const show = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient()}><Toaster />{node}</QueryClientProvider>);

beforeEach(() => {
  localStorage.clear();
  window.api = {
    getThumbnails: vi.fn().mockResolvedValue({}),
    getDistinctFiles: vi.fn().mockResolvedValue([]),
    setDistinctFiles: vi.fn().mockResolvedValue(undefined),
    undoJoin: vi.fn().mockResolvedValue(true),
    deleteBook: vi.fn().mockResolvedValue({ success: true }),
    onMetadataProgress: () => () => undefined,
    saveMetadata: vi.fn().mockImplementation(async (changes: Array<{ fileHash: string }>) => ({ batchId: "1", items: changes.map(({ fileHash }) => ({ from: fileHash, fileHash, outcome: "written", warnings: [] })) })),
    renameBookFile: vi.fn().mockResolvedValue({ success: true, filePath: "" }),
  } as unknown as typeof window.api;
});

describe("the duplicate finder", () => {
  const open = async (files: DocumentRecord[]) => {
    window.api.getDocuments = vi.fn().mockResolvedValue(files);
    window.api.joinBooks = vi.fn().mockImplementation(async (groups: unknown[]) => ({ undoId: "undo", joined: groups, failed: [] }));
    const onLibraryChanged = vi.fn();
    const onClose = vi.fn();
    show(<DuplicateFinderDialog open onClose={onClose} onLibraryChanged={onLibraryChanged} />);
    await waitFor(() => expect(screen.queryByText(/Analisando/)).not.toBeInTheDocument());
    return { onLibraryChanged, onClose };
  };

  it("joins the certain groups only, with what is on the screen, and undoes them together", async () => {
    const { onLibraryChanged } = await open([
      file("a", "Cosmos", { publisher: "Record" }), file("b", "Cosmos"),
      file("c", "Dune"), file("d", "Dune", { author: null }),
    ]);
    fireEvent.change(screen.getByLabelText("Subtítulo"), { target: { value: "Uma viagem" } });
    fireEvent.click(screen.getByRole("button", { name: "Juntar 1 livro" }));
    await waitFor(() => expect(window.api.joinBooks).toHaveBeenCalledTimes(1));
    expect(vi.mocked(window.api.joinBooks).mock.calls[0]![0]).toMatchObject([
      { fileHashes: ["a", "b"], patch: { title: "Cosmos", subtitle: "Uma viagem", author: "Ana Souza", publisher: "Record", series: "" } },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(window.api.undoJoin).toHaveBeenCalledWith("undo"));
    await waitFor(() => expect(onLibraryChanged).toHaveBeenCalledTimes(2));
  });

  it("searches the web for the name the book has now", async () => {
    window.api.searchBookMetadata = vi.fn().mockResolvedValue({ success: true, results: [], warnings: [] });
    window.api.findIsbn = vi.fn().mockResolvedValue(null);
    const { onClose } = await open([file("a", "Cosmos"), file("b", "Cosmos")]);
    expect(screen.getAllByRole("textbox")[0]).toBe(screen.getByLabelText("Título"));
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Cosmos Sagan" } });
    screen.getByRole("button", { name: "Buscar na web" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Buscar na web" }));
    await waitFor(() => expect(window.api.searchBookMetadata).toHaveBeenCalledWith(expect.anything(), "Cosmos Sagan", "title", expect.anything()));
    await waitFor(() => expect(screen.getByRole("button", { name: "Buscar na web" })).toBeEnabled());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("leaves a file out of its group, and a group with one book left cannot be joined", async () => {
    await open([file("a", "Cosmos"), file("b", "Cosmos"), file("c", "Cosmos")]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir b.epub" }));
    expect(screen.getByRole("button", { name: "Juntar 1 livro" })).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir c.epub" }));
    expect(screen.getByRole("button", { name: "Juntar" })).toBeDisabled();
  });

  it("dismisses a group for good, and sends a file to the trash", async () => {
    await open([file("a", "Cosmos"), file("b", "Cosmos"), file("c", "Dune"), file("d", "Dune")]);
    fireEvent.click(screen.getByRole("button", { name: "Não são o mesmo livro" }));
    await waitFor(() => expect(window.api.setDistinctFiles).toHaveBeenCalledWith([["a", "b"]], true));
    await waitFor(() => expect(screen.queryByText("Cosmos")).not.toBeInTheDocument());
    fireEvent.click(screen.getAllByRole("button", { name: "Mover para a lixeira" })[0]!);
    const buttons = screen.getAllByRole("button", { name: "Mover para a lixeira" });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(window.api.deleteBook).toHaveBeenCalledWith("c", true));
    expect(await screen.findByText("Nenhum duplicado encontrado.")).toBeInTheDocument();
  });

  it("keeps what was hidden in an older version", async () => {
    localStorage.setItem("lyceum_library_duplicateDismissed", JSON.stringify(["a|b", "log:x"]));
    await open([]);
    await waitFor(() => expect(window.api.setDistinctFiles).toHaveBeenCalledWith([["a", "b"]]));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("lyceum_library_duplicateDismissed")!)).toEqual(["log:x"]));
  });
});

describe("the editor of a book with many files", () => {
  const shared = { libraryBookId: "book", bookFiles: 2 };
  const files = [file("a", "Cosmos", shared), file("b", "Cosmos (scan)", { ...shared, fileType: "pdf", filePath: "/library/b.pdf", fileName: "b.pdf" })];
  const open = async () => {
    window.api.getLibraryBook = vi.fn().mockResolvedValue({ id: "book", values: { title: "Cosmos", author: "Ana Souza", rating: 0 }, detached: { a: [], b: ["title"] } });
    window.api.getFilesOfBook = vi.fn().mockResolvedValue(files);
    show(<MetadataEditor open books={[files[0] as unknown as BookWithThumbnail]} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByRole("button", { name: /^Geral/ });
  };
  const save = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(window.api.saveMetadata).toHaveBeenCalled());
    return vi.mocked(window.api.saveMetadata).mock.calls[0]![0];
  };

  it("changes the book, and the files that follow it, from the general entry", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Editora"), { target: { value: "Record" } });
    fireEvent.click(screen.getByRole("button", { name: /^EPUB/ }));
    expect(screen.getByLabelText("Editora")).toHaveValue("Record");
    expect(await save()).toEqual([{ fileHash: "a", patch: { publisher: "Record" }, scope: "book" }]);
  });

  it("asks the web for the title, and fills what is missing from there", async () => {
    window.api.searchBookMetadata = vi.fn().mockResolvedValue({ success: true, results: [], warnings: [] });
    window.api.findIsbn = vi.fn().mockResolvedValue(null);
    await open();
    expect(screen.getAllByRole("textbox")[0]).toBe(screen.getByLabelText("Título"));
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Cosmos Sagan" } });
    expect(screen.getByRole("button", { name: "Preencher vazios" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Buscar na web" }));
    await waitFor(() => expect(window.api.searchBookMetadata).toHaveBeenCalledWith(expect.anything(), "Cosmos Sagan", "title", expect.anything()));
  });

  it("unlinks only the field changed in a file, and links it back", async () => {
    await open();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^PDF.*diferente/ }));
    expect(screen.getByLabelText("Título")).toHaveValue("Cosmos (scan)");
    fireEvent.change(screen.getByLabelText("Editora"), { target: { value: "Scan" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Voltar ao geral" })[0]!);
    expect(screen.getByLabelText("Título")).toHaveValue("Cosmos");
    fireEvent.click(screen.getByRole("button", { name: /^Geral/ }));
    expect(screen.getByLabelText("Editora")).toHaveValue("");
    expect(await save()).toEqual([{ fileHash: "b", patch: { publisher: "Scan" }, scope: "file", attach: ["title"] }]);
  });
});
