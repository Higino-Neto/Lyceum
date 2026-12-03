import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Dialog, { DialogActions } from "../../components/ui/Dialog";

// jsdom has no layout: report a box so controls count as visible.
const originalRects = Element.prototype.getClientRects;
beforeEach(() => {
  Element.prototype.getClientRects = function () {
    return [{ width: 1, height: 1 }] as unknown as DOMRectList;
  };
});
afterEach(() => {
  Element.prototype.getClientRects = originalRects;
});

function renderDialog(props: Partial<Parameters<typeof Dialog>[0]> = {}) {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  const utils = render(
    <>
      <button type="button">outside</button>
      <Dialog
        open
        title="Rename"
        onClose={onClose}
        footer={<DialogActions cancelLabel="Cancel" confirmLabel="Save" onCancel={onClose} onConfirm={onConfirm} />}
        {...props}
      >
        <input aria-label="Name" />
      </Dialog>
    </>,
  );
  return { ...utils, onClose, onConfirm };
}

describe("Dialog", () => {
  it("is labelled by its title and moves focus inside", () => {
    renderDialog();
    const dialog = screen.getByRole("dialog", { name: "Rename" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("closes on Escape without letting the key reach page shortcuts", () => {
    const pageHandler = vi.fn();
    window.addEventListener("keydown", pageHandler);
    const { onClose } = renderDialog();
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(pageHandler).not.toHaveBeenCalled();
    window.removeEventListener("keydown", pageHandler);
  });

  it("keeps Tab inside the dialog", () => {
    renderDialog();
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.keyDown(save, { key: "Tab" });
    expect(screen.getByLabelText("Name")).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Tab", shiftKey: true });
    expect(save).toHaveFocus();
  });

  it("returns focus to the previously focused element when closed", () => {
    const { rerender } = render(<button type="button">opener</button>);
    const opener = screen.getByRole("button", { name: "opener" });
    opener.focus();
    rerender(
      <>
        <button type="button">opener</button>
        <Dialog open title="T" onClose={() => undefined}><input aria-label="Field" /></Dialog>
      </>,
    );
    expect(screen.getByLabelText("Field")).toHaveFocus();
    rerender(
      <>
        <button type="button">opener</button>
        <Dialog open={false} title="T" onClose={() => undefined}><input aria-label="Field" /></Dialog>
      </>,
    );
    expect(opener).toHaveFocus();
  });

  it("submits through the form when onSubmit is given", () => {
    const onSubmit = vi.fn();
    render(
      <Dialog
        open
        title="New folder"
        onSubmit={onSubmit}
        footer={<DialogActions cancelLabel="Cancel" confirmLabel="Create" onCancel={() => undefined} />}
      >
        <input aria-label="Folder" />
      </Dialog>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
