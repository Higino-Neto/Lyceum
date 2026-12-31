// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import LibrarySidebar from "./LibrarySidebar";

function open(drawer: boolean) {
  const onClose = vi.fn();
  render(
    <LibrarySidebar open drawer={drawer} width={256} reduceMotion onClose={onClose} onResizeStart={vi.fn()}>
      <input aria-label="search" />
    </LibrarySidebar>,
  );
  return onClose;
}

it("closes the drawer with Escape, but not while typing in it", () => {
  const onClose = open(true);
  fireEvent.keyDown(screen.getByLabelText("search"), { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("leaves Escape alone when it is a column", () => {
  const onClose = open(false);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
});
