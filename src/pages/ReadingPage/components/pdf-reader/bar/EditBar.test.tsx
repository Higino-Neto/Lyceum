// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import toast from "react-hot-toast";
import { afterEach, expect, it, vi } from "vitest";
import { EditBar } from "./EditBar";

const state = { tool: "select", kind: null, color: null, size: null } as never;

function open(answer: unknown) {
  const send = vi.fn();
  vi.stubGlobal("api", { openImageDialog: async () => "/home/me/photo.webp", readImageDataUrl: async () => answer });
  render(<EditBar state={state} modified={false} send={send} onSave={vi.fn()} onDone={vi.fn()} onRelease={vi.fn()} />);
  fireEvent.click(screen.getByTitle(/^(Image|Imagem)$/));
  return send;
}

afterEach(() => vi.unstubAllGlobals());

it("puts the chosen image on the page", async () => {
  const send = open({ success: true, data: "data:image/webp;base64,AAAA" });
  await waitFor(() => expect(send).toHaveBeenCalledWith({ image: "data:image/webp;base64,AAAA" }));
});

it("says when the image cannot be read", async () => {
  const error = vi.spyOn(toast, "error").mockReturnValue("");
  const send = open({ success: false, error: "Invalid image file" });
  await waitFor(() => expect(error).toHaveBeenCalled());
  expect(send).not.toHaveBeenCalled();
});
