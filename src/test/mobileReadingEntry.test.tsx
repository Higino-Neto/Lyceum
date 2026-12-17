import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MobileConfirmProvider } from "../mobile/MobileConfirmDialog";
import MobileReadingEntryScreen from "../mobile/MobileReadingEntryScreen";

const api = vi.hoisted(() => ({
  getCategories: vi.fn(), getUserReadings: vi.fn(), getOrCreateBookRecord: vi.fn(),
  createReadingEntry: vi.fn(), updateReadingEntry: vi.fn(), deleteReadingEntry: vi.fn(),
}));
vi.mock("../api/database", () => ({ ...api, isAccountQueryEnabled: () => true }));
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: toastSuccess, error: vi.fn(), dismiss: vi.fn() }) }));

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><MobileConfirmProvider><MobileReadingEntryScreen books={[]} sessionEmail="reader@example.com" onOpenProfile={vi.fn()} /></MobileConfirmProvider></QueryClientProvider>);
}

const categoriesLoaded = () => waitFor(() => expect(api.getCategories).toHaveBeenCalled());

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  api.getCategories.mockResolvedValue([{ id: "fiction", name: "Ficção" }]);
  api.getUserReadings.mockResolvedValue([]);
  api.getOrCreateBookRecord.mockResolvedValue("remote-book");
  api.createReadingEntry.mockResolvedValue("entry-1");
  api.updateReadingEntry.mockResolvedValue(undefined);
});

describe("mobile reading entry", () => {
  it("shows field errors before sending an incomplete reading", async () => {
    renderScreen();
    await categoriesLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Salvar leitura" }));
    expect(screen.getByText("Escolha ou informe um livro.")).toBeInTheDocument();
    expect(screen.getByText("Informe um número inteiro de páginas maior que zero.")).toBeInTheDocument();
    expect(api.createReadingEntry).not.toHaveBeenCalled();
  });

  it("registers a manual book with pages and minutes, then confirms with a toast", async () => {
    renderScreen();
    await categoriesLoaded();
    fireEvent.click(screen.getByRole("button", { name: /Escolher livro ou digitar título/ }));
    const bookSearch = screen.getByPlaceholderText("Buscar na biblioteca ou no histórico");
    expect(bookSearch).toHaveClass("mobile-field-with-icon");
    fireEvent.change(bookSearch, { target: { value: "Livro manual" } });
    fireEvent.click(screen.getByRole("button", { name: /Usar “Livro manual”/ }));
    fireEvent.change(screen.getByLabelText("Páginas lidas"), { target: { value: "24" } });
    fireEvent.change(screen.getByLabelText("Tempo de leitura"), { target: { value: "30" } });
    fireEvent.click(screen.getByLabelText("Categoria"));
    fireEvent.click(await screen.findByRole("button", { name: "Ficção" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar leitura" }));
    await waitFor(() => expect(api.getOrCreateBookRecord).toHaveBeenCalledWith(expect.objectContaining({ title: "Livro manual", categoryId: "fiction" })));
    await waitFor(() => expect(api.createReadingEntry).toHaveBeenCalledWith("Livro manual", 24, expect.any(String), 30, "fiction", "remote-book"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(expect.stringContaining("24"), expect.anything()));
  });

  it("edits a past reading with the shared validation", async () => {
    api.getUserReadings.mockResolvedValue([{ id: "entry-1", source_name: "Livro antigo", pages: 10, reading_time: 20, reading_date: "2026-09-01", category_id: "fiction", book_id: "remote-book" }]);
    renderScreen();
    await categoriesLoaded();
    fireEvent.click(screen.getByRole("tab", { name: "Histórico" }));
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Páginas lidas"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(screen.getByText("Informe um número inteiro de páginas maior que zero.")).toBeInTheDocument();
    expect(api.updateReadingEntry).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Páginas lidas"), { target: { value: "18" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(api.updateReadingEntry).toHaveBeenCalledWith("entry-1", "Livro antigo", 18, "2026-09-01", 20, "fiction"));
  });
});
