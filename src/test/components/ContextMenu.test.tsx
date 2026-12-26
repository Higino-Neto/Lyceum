import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "../../i18n";
import ContextMenu, { type ContextMenuEntry } from "../../components/ui/ContextMenu";

function open(entries: ContextMenuEntry[]) {
  const onClose = vi.fn();
  render(<ContextMenu x={10} y={10} label="Livro" title="Dom Casmurro" entries={entries} onClose={onClose} />);
  return onClose;
}

describe("ContextMenu", () => {
  it("runs an item once and closes", () => {
    const onSelect = vi.fn();
    const onClose = open([{ id: "open", label: "Abrir", onSelect }]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Abrir" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes into a submenu and back with the arrows, over disabled items and lines", () => {
    const onSelect = vi.fn();
    const onClose = open([
      { id: "open", label: "Abrir" }, "separator", { id: "off", label: "Desligado", disabled: true },
      { id: "status", label: "Status", items: [{ id: "read", label: "Lido", checked: true, onSelect }] },
    ]);
    const menu = screen.getByRole("menu", { name: "Livro" });
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Abrir" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    const status = screen.getByRole("menuitem", { name: "Status" });
    expect(status).toHaveFocus();
    fireEvent.click(status);
    const sub = screen.getByRole("menu", { name: "Status" });
    expect(within(sub).getByRole("menuitemcheckbox", { name: "Lido" })).toHaveFocus();
    fireEvent.keyDown(sub, { key: "ArrowLeft" });
    expect(screen.queryByRole("menu", { name: "Status" })).toBeNull();
    expect(status).toHaveFocus();
    fireEvent.click(status);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Lido" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape and with a press outside", () => {
    const onClose = open([{ id: "open", label: "Abrir" }]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
